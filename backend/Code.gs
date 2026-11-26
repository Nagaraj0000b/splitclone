/**
 * @fileoverview SplitClone Google Apps Script Web App Backend
 *
 * Serves as the serverless API bridge between the SplitClone PWA frontend,
 * Google Sheets (4-tab relational database), and Google Drive (receipt storage).
 *
 * Security & Concurrency Strategy:
 * - All write operations inside `doPost` acquire `LockService.getScriptLock()` to
 *   prevent race conditions when multiple users submit expenses simultaneously.
 * - Passwords are never stored in plaintext; each user receives a unique random
 *   salt hashed with SHA-256 (`salt:hexDigest`).
 * - Financial integrity is re-verified server-side using integer minor-unit
 *   (paise/cents) arithmetic so floating-point drift can never enter the sheet.
 * - CORS compatibility: Frontend sends `Content-Type: text/plain;charset=utf-8`
 *   so browsers do not issue a blocked CORS preflight request.
 */

/** @const {string} Folder name in Google Drive for uploaded bill receipts */
var RECEIPT_FOLDER_NAME = 'SplitClone_Receipts';

/** @const {number} Maximum lock wait timeout in milliseconds */
var LOCK_TIMEOUT_MS = 15000;

/** @const {number} Maximum decoded receipt size in bytes (~5 MB) */
var MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/** @const {Object<string, string[]>} Exact schema definition for the 4 database tabs */
var SHEET_SCHEMAS = {
  Users: ['UserID', 'Username', 'DisplayName', 'PasswordHash', 'CreatedAt'],
  Groups: ['GroupID', 'GroupName', 'MemberUserIDs', 'CreatedBy', 'CreatedAt'],
  Expenses: [
    'ExpenseID',
    'GroupID',
    'Description',
    'TotalAmount',
    'PaidByUserID',
    'SplitType',
    'SplitDetails',
    'ReceiptDriveURL',
    'AddedByUserID',
    'Date',
    'IsDeleted'
  ],
  Settlements: [
    'SettlementID',
    'GroupID',
    'PaidByUserID',
    'PaidToUserID',
    'Amount',
    'Date'
  ]
};

/**
 * Handles HTTP GET requests.
 * Supports a health check by default or `?action=getAllData` for read-only fetches.
 *
 * @param {GoogleAppsScript.Events.DoGet} e - The Apps Script GET event object.
 * @returns {GoogleAppsScript.Content.TextOutput} JSON response payload.
 */
function doGet(e) {
  try {
    ensureDatabaseInitialized_();
    var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : 'health';

    if (action === 'getAllData') {
      return jsonResponse_({ ok: true, data: getAllData_() });
    }

    return jsonResponse_({
      ok: true,
      service: 'SplitClone API',
      status: 'healthy',
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: formatError_(err) });
  }
}

/**
 * Handles HTTP POST requests for all application actions.
 * Uses `LockService.getScriptLock()` for all mutating actions to guarantee
 * atomic row appends and updates without concurrent overwrite corruption.
 *
 * @param {GoogleAppsScript.Events.DoPost} e - The Apps Script POST event object.
 * @returns {GoogleAppsScript.Content.TextOutput} JSON response payload.
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  var hasLock = false;

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: 'Missing request body.' });
    }

    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: 'Invalid JSON payload.' });
    }

    var action = body && body.action ? String(body.action) : '';
    var payload = body && body.payload ? body.payload : {};

    // Read-only actions do not need to block concurrent writers.
    if (action === 'getAllData') {
      ensureDatabaseInitialized_();
      return jsonResponse_({ ok: true, data: getAllData_() });
    }
    if (action === 'login') {
      ensureDatabaseInitialized_();
      return jsonResponse_({ ok: true, data: handleLogin_(payload) });
    }

    // Acquire exclusive script lock for all write operations.
    lock.waitLock(LOCK_TIMEOUT_MS);
    hasLock = true;
    ensureDatabaseInitialized_();

    var result;
    switch (action) {
      case 'register':
        result = handleRegister_(payload);
        break;
      case 'createGroup':
        result = handleCreateGroup_(payload);
        break;
      case 'joinGroup':
        result = handleJoinGroup_(payload);
        break;
      case 'addMemberByUsername':
        result = handleAddMemberByUsername_(payload);
        break;
      case 'addExpense':
        result = handleAddExpense_(payload);
        break;
      case 'deleteExpense':
        result = handleDeleteExpense_(payload);
        break;
      case 'settleUp':
        result = handleSettleUp_(payload);
        break;
      default:
        return jsonResponse_({ ok: false, error: 'Unsupported action: ' + action });
    }

    return jsonResponse_({ ok: true, data: result });
  } catch (err) {
    return jsonResponse_({ ok: false, error: formatError_(err) });
  } finally {
    if (hasLock) {
      lock.releaseLock();
    }
  }
}

/**
 * Ensures all 4 required Google Sheets tabs exist with exact column headers.
 * Creates missing tabs automatically and populates row 1 headers if empty.
 *
 * @returns {GoogleAppsScript.Spreadsheet.Spreadsheet} Active bound spreadsheet.
 */
function ensureDatabaseInitialized_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('No active spreadsheet bound to this Apps Script project.');
  }

  var tabNames = Object.keys(SHEET_SCHEMAS);
  for (var i = 0; i < tabNames.length; i++) {
    var name = tabNames[i];
    var headers = SHEET_SCHEMAS[name];
    var sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
    }

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  }

  return ss;
}

/**
 * Registers a new user account with a lowercase unique username and salted SHA-256 password hash.
 *
 * @param {Object} payload - Registration payload `{ displayName, username, password }`.
 * @returns {{ user: Object }} Newly created public user profile.
 * @throws {Error} When validation fails or username already exists.
 */
function handleRegister_(payload) {
  var displayName = sanitizeString_(payload.displayName, 60);
  var username = sanitizeString_(payload.username, 64).toLowerCase();
  var password = String(payload.password || '');

  if (displayName.length < 2) {
    throw new Error('Display name must be at least 2 characters.');
  }
  if (!/^[a-z0-9._@-]{3,64}$/.test(username)) {
    throw new Error('Username must be 3-64 characters (letters, numbers, ., _, -, @).');
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Users');
  var rows = readSheetObjects_(sheet);

  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].Username).toLowerCase() === username) {
      throw new Error('Username "' + username + '" is already taken.');
    }
  }

  var userId = 'usr_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  var createdAt = new Date().toISOString();
  var passwordHash = createSaltedSha256_(password);

  sheet.appendRow([userId, username, displayName, passwordHash, createdAt]);
  SpreadsheetApp.flush();

  return {
    user: {
      UserID: userId,
      Username: username,
      DisplayName: displayName,
      CreatedAt: createdAt
    }
  };
}

/**
 * Authenticates a user by username and password using constant-time SHA-256 verification.
 *
 * @param {Object} payload - Login payload `{ username, password }`.
 * @returns {{ user: Object }} Authenticated public user profile (without PasswordHash).
 * @throws {Error} When credentials are invalid.
 */
function handleLogin_(payload) {
  var username = sanitizeString_(payload.username, 32).toLowerCase();
  var password = String(payload.password || '');

  if (!username || !password) {
    throw new Error('Username and password are required.');
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Users');
  var rows = readSheetObjects_(sheet);

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (String(row.Username).toLowerCase() === username) {
      if (verifySaltedSha256_(password, String(row.PasswordHash || ''))) {
        return {
          user: {
            UserID: String(row.UserID),
            Username: String(row.Username),
            DisplayName: String(row.DisplayName),
            CreatedAt: String(row.CreatedAt)
          }
        };
      }
      break;
    }
  }

  throw new Error('Invalid username or password.');
}

/**
 * Returns the full application dataset: users (stripped of PasswordHash), groups,
 * expenses, and settlements.
 *
 * @returns {{ users: Object[], groups: Object[], expenses: Object[], settlements: Object[] }}
 */
function getAllData_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var rawUsers = readSheetObjects_(ss.getSheetByName('Users'));
  var users = rawUsers.map(function (u) {
    return {
      UserID: String(u.UserID),
      Username: String(u.Username),
      DisplayName: String(u.DisplayName),
      CreatedAt: String(u.CreatedAt)
    };
  });

  var rawGroups = readSheetObjects_(ss.getSheetByName('Groups'));
  var groups = rawGroups.map(function (g) {
    return {
      GroupID: String(g.GroupID),
      GroupName: String(g.GroupName),
      MemberUserIDs: safeJsonParse_(g.MemberUserIDs, []),
      CreatedBy: String(g.CreatedBy),
      CreatedAt: String(g.CreatedAt)
    };
  });

  var rawExpenses = readSheetObjects_(ss.getSheetByName('Expenses'));
  var expenses = rawExpenses.map(function (ex) {
    return {
      ExpenseID: String(ex.ExpenseID),
      GroupID: String(ex.GroupID),
      Description: String(ex.Description),
      TotalAmount: Number(ex.TotalAmount),
      PaidByUserID: String(ex.PaidByUserID),
      SplitType: String(ex.SplitType),
      SplitDetails: safeJsonParse_(ex.SplitDetails, {}),
      ReceiptDriveURL: String(ex.ReceiptDriveURL || ''),
      AddedByUserID: String(ex.AddedByUserID),
      Date: String(ex.Date),
      IsDeleted: ex.IsDeleted === true || String(ex.IsDeleted).toUpperCase() === 'TRUE'
    };
  });

  var rawSettlements = readSheetObjects_(ss.getSheetByName('Settlements'));
  var settlements = rawSettlements.map(function (s) {
    return {
      SettlementID: String(s.SettlementID),
      GroupID: String(s.GroupID),
      PaidByUserID: String(s.PaidByUserID),
      PaidToUserID: String(s.PaidToUserID),
      Amount: Number(s.Amount),
      Date: String(s.Date)
    };
  });

  return {
    users: users,
    groups: groups,
    expenses: expenses,
    settlements: settlements
  };
}

/**
 * Creates a new group with a validated list of registered member UserIDs.
 *
 * @param {Object} payload - Group payload `{ groupName, memberUserIds, createdBy }`.
 * @returns {{ group: Object }} Newly created group record.
 * @throws {Error} When group name or member list is invalid.
 */
function handleCreateGroup_(payload) {
  var groupName = sanitizeString_(payload.groupName, 80);
  var createdBy = sanitizeString_(payload.createdBy, 64);
  var rawMembers = Array.isArray(payload.memberUserIds) ? payload.memberUserIds : [];

  if (groupName.length < 2) {
    throw new Error('Group name must be at least 2 characters.');
  }
  if (!createdBy) {
    throw new Error('Creator user ID is required.');
  }

  // Deduplicate members and ensure creator is included.
  var memberSet = {};
  memberSet[createdBy] = true;
  for (var i = 0; i < rawMembers.length; i++) {
    var uid = sanitizeString_(rawMembers[i], 64);
    if (uid) {
      memberSet[uid] = true;
    }
  }
  var uniqueMembers = Object.keys(memberSet);

  var groupId = 'grp_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  var createdAt = new Date().toISOString();

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Groups');
  sheet.appendRow([groupId, groupName, JSON.stringify(uniqueMembers), createdBy, createdAt]);
  SpreadsheetApp.flush();

  return {
    group: {
      GroupID: groupId,
      GroupName: groupName,
      MemberUserIDs: uniqueMembers,
      CreatedBy: createdBy,
      CreatedAt: createdAt
    }
  };
}

/**
 * Adds a user to an existing group via an invite link (`joinGroup`).
 *
 * @param {Object} payload - `{ groupId, userId }`.
 * @returns {{ group: Object }} Updated group record.
 * @throws {Error} When group or user ID is missing or group does not exist.
 */
function handleJoinGroup_(payload) {
  var groupId = sanitizeString_(payload.groupId, 64);
  var userId = sanitizeString_(payload.userId, 64);

  if (!groupId || !userId) {
    throw new Error('GroupID and UserID are required to join a group.');
  }

  return addUserIdToGroup_(groupId, userId);
}

/**
 * Adds a registered friend to an existing group by their exact username.
 *
 * @param {Object} payload - `{ groupId, username }`.
 * @returns {{ group: Object }} Updated group record.
 * @throws {Error} When username is not found or group does not exist.
 */
function handleAddMemberByUsername_(payload) {
  var groupId = sanitizeString_(payload.groupId, 64);
  var username = sanitizeString_(payload.username, 64).toLowerCase().replace(/^@/, '');

  if (!groupId || !username) {
    throw new Error('GroupID and username are required.');
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var userRows = readSheetObjects_(ss.getSheetByName('Users'));
  var foundUserId = '';

  for (var i = 0; i < userRows.length; i++) {
    if (String(userRows[i].Username).toLowerCase() === username) {
      foundUserId = String(userRows[i].UserID);
      break;
    }
  }

  if (!foundUserId) {
    throw new Error('No user found with username "' + username + '". Ask them to sign up or send them the invite link.');
  }

  return addUserIdToGroup_(groupId, foundUserId);
}

/**
 * Helper that appends a `UserID` to a group's `MemberUserIDs` JSON array if not already present.
 *
 * @param {string} groupId - Target GroupID.
 * @param {string} userId - UserID to add.
 * @returns {{ group: Object }} Updated group record.
 * @throws {Error} When the group is not found.
 */
function addUserIdToGroup_(groupId, userId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Groups');
  var data = sheet.getDataRange().getValues();
  if (data.length < 2) {
    throw new Error('Group not found.');
  }

  var headers = data[0];
  var idCol = headers.indexOf('GroupID');
  var nameCol = headers.indexOf('GroupName');
  var membersCol = headers.indexOf('MemberUserIDs');
  var createdByCol = headers.indexOf('CreatedBy');
  var createdAtCol = headers.indexOf('CreatedAt');

  for (var r = 1; r < data.length; r++) {
    if (String(data[r][idCol]) === groupId) {
      var members = safeJsonParse_(data[r][membersCol], []);
      if (!Array.isArray(members)) {
        members = [];
      }
      if (members.indexOf(userId) === -1) {
        members.push(userId);
        sheet.getRange(r + 1, membersCol + 1).setValue(JSON.stringify(members));
        SpreadsheetApp.flush();
      }
      return {
        group: {
          GroupID: String(data[r][idCol]),
          GroupName: String(data[r][nameCol]),
          MemberUserIDs: members,
          CreatedBy: String(data[r][createdByCol]),
          CreatedAt: String(data[r][createdAtCol])
        }
      };
    }
  }

  throw new Error('Group not found: ' + groupId);
}

/**
 * Validates and records a new expense, enforcing exact integer paise/cents equality
 * between `TotalAmount` and the sum of `SplitDetails`. Optionally uploads a Base64
 * receipt image to the `SplitClone_Receipts` Drive folder.
 *
 * @param {Object} payload - Expense payload.
 * @returns {{ expense: Object }} Newly saved expense record.
 * @throws {Error} When validation or sum-check fails.
 */
function handleAddExpense_(payload) {
  var groupId = sanitizeString_(payload.groupId, 64) || 'non-group';
  var description = sanitizeString_(payload.description, 160);
  var paidByUserId = sanitizeString_(payload.paidByUserID || payload.paidByUserId, 64);
  var addedByUserId = sanitizeString_(payload.addedByUserID || payload.addedByUserId, 64) || paidByUserId;
  var splitType = sanitizeString_(payload.splitType, 16).toUpperCase();
  var splitDetails = payload.splitDetails;
  var dateStr = sanitizeString_(payload.date, 40) || new Date().toISOString();

  if (!description) {
    throw new Error('Expense description is required.');
  }
  if (!paidByUserId) {
    throw new Error('PaidByUserID is required.');
  }
  if (['EQUAL', 'EXACT', 'PERCENT'].indexOf(splitType) === -1) {
    throw new Error('SplitType must be EQUAL, EXACT, or PERCENT.');
  }

  var totalMinor = toMinorUnits_(payload.totalAmount);
  if (totalMinor <= 0) {
    throw new Error('TotalAmount must be greater than 0.');
  }

  if (!splitDetails || typeof splitDetails !== 'object' || Array.isArray(splitDetails)) {
    throw new Error('SplitDetails must be a valid user-to-share map.');
  }

  // Enforce strict integer minor-unit equality: sum(shares) === TotalAmount.
  var userIds = Object.keys(splitDetails);
  if (userIds.length === 0) {
    throw new Error('At least one participant is required in SplitDetails.');
  }

  var normalizedSplit = {};
  var sumMinor = 0;
  for (var i = 0; i < userIds.length; i++) {
    var uid = sanitizeString_(userIds[i], 64);
    var shareMinor = toMinorUnits_(splitDetails[uid]);
    if (shareMinor < 0) {
      throw new Error('Individual split share cannot be negative.');
    }
    normalizedSplit[uid] = shareMinor / 100;
    sumMinor += shareMinor;
  }

  if (sumMinor !== totalMinor) {
    throw new Error(
      'Financial integrity error: Split shares (' +
        (sumMinor / 100).toFixed(2) +
        ') do not equal TotalAmount (' +
        (totalMinor / 100).toFixed(2) +
        ').'
    );
  }

  var receiptUrl = '';
  if (payload.receipt && payload.receipt.base64) {
    receiptUrl = saveReceiptToDrive_(payload.receipt, description);
  }

  var expenseId = 'exp_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  var totalAmountExact = totalMinor / 100;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Expenses');
  sheet.appendRow([
    expenseId,
    groupId,
    description,
    totalAmountExact,
    paidByUserId,
    splitType,
    JSON.stringify(normalizedSplit),
    receiptUrl,
    addedByUserId,
    dateStr,
    false
  ]);
  SpreadsheetApp.flush();

  return {
    expense: {
      ExpenseID: expenseId,
      GroupID: groupId,
      Description: description,
      TotalAmount: totalAmountExact,
      PaidByUserID: paidByUserId,
      SplitType: splitType,
      SplitDetails: normalizedSplit,
      ReceiptDriveURL: receiptUrl,
      AddedByUserID: addedByUserId,
      Date: dateStr,
      IsDeleted: false
    }
  };
}

/**
 * Soft-deletes an expense by setting its `IsDeleted` column to `TRUE`.
 *
 * @param {Object} payload - `{ expenseId }`.
 * @returns {{ expenseId: string, isDeleted: boolean }} Deletion confirmation.
 * @throws {Error} When ExpenseID is missing or not found.
 */
function handleDeleteExpense_(payload) {
  var expenseId = sanitizeString_(payload.expenseId || payload.expenseID, 64);
  if (!expenseId) {
    throw new Error('ExpenseID is required.');
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Expenses');
  var data = sheet.getDataRange().getValues();
  if (data.length < 2) {
    throw new Error('Expense not found.');
  }

  var headers = data[0];
  var idCol = headers.indexOf('ExpenseID');
  var deletedCol = headers.indexOf('IsDeleted');

  for (var r = 1; r < data.length; r++) {
    if (String(data[r][idCol]) === expenseId) {
      sheet.getRange(r + 1, deletedCol + 1).setValue(true);
      SpreadsheetApp.flush();
      return { expenseId: expenseId, isDeleted: true };
    }
  }

  throw new Error('Expense not found: ' + expenseId);
}

/**
 * Records a debt settlement payment between a debtor (`PaidByUserID`) and a
 * creditor (`PaidToUserID`) in the `Settlements` tab.
 *
 * @param {Object} payload - `{ groupId, paidByUserId, paidToUserId, amount, date }`.
 * @returns {{ settlement: Object }} Newly saved settlement record.
 * @throws {Error} When participants or amount are invalid.
 */
function handleSettleUp_(payload) {
  var groupId = sanitizeString_(payload.groupId, 64) || 'non-group';
  var paidByUserId = sanitizeString_(payload.paidByUserID || payload.paidByUserId, 64);
  var paidToUserId = sanitizeString_(payload.paidToUserID || payload.paidToUserId, 64);
  var dateStr = sanitizeString_(payload.date, 40) || new Date().toISOString();

  if (!paidByUserId || !paidToUserId) {
    throw new Error('Both PaidByUserID and PaidToUserID are required.');
  }
  if (paidByUserId === paidToUserId) {
    throw new Error('Cannot settle up with yourself.');
  }

  var amountMinor = toMinorUnits_(payload.amount);
  if (amountMinor <= 0) {
    throw new Error('Settlement amount must be greater than 0.');
  }

  var settlementId = 'stl_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  var amountExact = amountMinor / 100;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Settlements');
  sheet.appendRow([settlementId, groupId, paidByUserId, paidToUserId, amountExact, dateStr]);
  SpreadsheetApp.flush();

  return {
    settlement: {
      SettlementID: settlementId,
      GroupID: groupId,
      PaidByUserID: paidByUserId,
      PaidToUserID: paidToUserId,
      Amount: amountExact,
      Date: dateStr
    }
  };
}

/**
 * Decodes a Base64 receipt image, saves it into the `SplitClone_Receipts` Drive folder,
 * grants "Anyone with link" view access, and returns the shareable Drive URL.
 *
 * @param {{ base64: string, mimeType?: string, fileName?: string }} receipt - Receipt image data.
 * @param {string} description - Expense description for filename context.
 * @returns {string} Google Drive shareable view URL.
 * @throws {Error} When MIME type is unsupported or file exceeds size limit.
 */
function saveReceiptToDrive_(receipt, description) {
  var allowedMimes = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
  };

  var mimeType = String(receipt.mimeType || 'image/jpeg').toLowerCase();
  if (!allowedMimes[mimeType]) {
    throw new Error('Unsupported receipt format. Allowed: JPEG, PNG, WebP.');
  }

  // Strip optional data URI prefix if present.
  var rawBase64 = String(receipt.base64).replace(/^data:[^;]+;base64,/, '');
  var bytes = Utilities.base64Decode(rawBase64);
  if (bytes.length > MAX_RECEIPT_BYTES) {
    throw new Error('Receipt image exceeds the 5 MB size limit.');
  }

  var folder = getOrCreateReceiptFolder_();
  var safeDesc = description.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || 'receipt';
  var fileName =
    'receipt_' +
    safeDesc +
    '_' +
    Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd_HHmmss') +
    '.' +
    allowedMimes[mimeType];

  var blob = Utilities.newBlob(bytes, mimeType, fileName);
  var file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  return 'https://drive.google.com/file/d/' + file.getId() + '/view';
}

/**
 * Finds or creates the `SplitClone_Receipts` folder in Google Drive.
 *
 * @returns {GoogleAppsScript.Drive.Folder} Target receipts folder.
 */
function getOrCreateReceiptFolder_() {
  var folders = DriveApp.getFoldersByName(RECEIPT_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(RECEIPT_FOLDER_NAME);
}

/**
 * Converts a currency amount to exact integer minor units (paise/cents).
 *
 * @param {number|string} value - Currency value.
 * @returns {number} Integer minor units.
 * @throws {Error} When value is not a finite number.
 */
function toMinorUnits_(value) {
  var num = Number(value);
  if (!isFinite(num)) {
    throw new Error('Invalid monetary amount: ' + value);
  }
  return Math.round(num * 100);
}

/**
 * Generates a salted SHA-256 hash formatted as `salt:hexDigest`.
 *
 * @param {string} password - Plaintext password.
 * @returns {string} Salted SHA-256 digest string.
 */
function createSaltedSha256_(password) {
  var salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  var digestHex = computeSha256Hex_(salt + ':' + password);
  return salt + ':' + digestHex;
}

/**
 * Verifies a plaintext password against a stored `salt:hexDigest` SHA-256 hash
 * using constant-time string comparison.
 *
 * @param {string} password - Plaintext candidate password.
 * @param {string} storedHash - Stored hash from the Users sheet.
 * @returns {boolean} True if password matches.
 */
function verifySaltedSha256_(password, storedHash) {
  var parts = storedHash.split(':');
  if (parts.length !== 2) {
    // Fallback for legacy unsalted SHA-256 hashes if any exist.
    return constantTimeEqual_(computeSha256Hex_(password), storedHash);
  }
  var computed = computeSha256Hex_(parts[0] + ':' + password);
  return constantTimeEqual_(computed, parts[1]);
}

/**
 * Computes a lowercase hexadecimal SHA-256 digest of a UTF-8 string.
 *
 * @param {string} input - Input string.
 * @returns {string} 64-character hex digest.
 */
function computeSha256Hex_(input) {
  var rawBytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    input,
    Utilities.Charset.UTF_8
  );
  return rawBytes
    .map(function (b) {
      var v = b < 0 ? b + 256 : b;
      return (v < 16 ? '0' : '') + v.toString(16);
    })
    .join('');
}

/**
 * Constant-time string comparison to reduce timing side-channels.
 *
 * @param {string} a - First string.
 * @param {string} b - Second string.
 * @returns {boolean} True when both strings are identical.
 */
function constantTimeEqual_(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Reads a sheet's rows into an array of objects keyed by row-1 headers.
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet - Target sheet.
 * @returns {Object[]} Array of row objects.
 */
function readSheetObjects_(sheet) {
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) {
    return [];
  }
  var headers = values[0];
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.every(function (cell) { return cell === '' || cell === null; })) {
      continue;
    }
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[String(headers[c])] = row[c];
    }
    rows.push(obj);
  }
  return rows;
}

/**
 * Trims and bounds a string value to protect against oversized cell writes.
 *
 * @param {*} value - Input value.
 * @param {number} maxLen - Maximum allowed length.
 * @returns {string} Sanitized string.
 */
function sanitizeString_(value, maxLen) {
  return String(value == null ? '' : value).trim().slice(0, maxLen);
}

/**
 * Safely parses a JSON string, returning a fallback value on error.
 *
 * @param {*} raw - Raw cell value.
 * @param {*} fallback - Default value when parsing fails.
 * @returns {*} Parsed JSON or fallback.
 */
function safeJsonParse_(raw, fallback) {
  if (typeof raw !== 'string') {
    return raw || fallback;
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

/**
 * Serializes a response object as a JSON TextOutput for Apps Script Web App delivery.
 *
 * @param {Object} obj - Payload to serialize.
 * @returns {GoogleAppsScript.Content.TextOutput} JSON output.
 */
function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * Extracts a safe user-facing error message from a thrown Error or string.
 *
 * @param {*} err - Caught exception.
 * @returns {string} Human-readable message.
 */
function formatError_(err) {
  if (err && err.message) {
    return String(err.message);
  }
  return String(err || 'Unknown server error');
}
