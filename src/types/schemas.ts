import { z } from 'zod';

/**
 * Default synthetic GroupID used for "All Friends / Non-Group Expenses".
 */
export const NON_GROUP_ID = 'non-group';

/**
 * Supported expense split calculation modes.
 */
export const SplitTypeSchema = z.enum(['EQUAL', 'EXACT', 'PERCENT']);
export type SplitType = z.infer<typeof SplitTypeSchema>;

/**
 * Public user profile returned by the Apps Script backend (PasswordHash excluded).
 */
export const UserSchema = z.object({
  UserID: z.string().min(1),
  Username: z.string().min(1),
  DisplayName: z.string().min(1),
  CreatedAt: z.string(),
});
export type User = z.infer<typeof UserSchema>;

/**
 * Group record stored in the `Groups` sheet.
 */
export const GroupSchema = z.object({
  GroupID: z.string().min(1),
  GroupName: z.string().min(1),
  MemberUserIDs: z.array(z.string().min(1)),
  CreatedBy: z.string().min(1),
  CreatedAt: z.string(),
});
export type Group = z.infer<typeof GroupSchema>;

/**
 * Expense record stored in the `Expenses` sheet.
 */
export const ExpenseSchema = z.object({
  ExpenseID: z.string().min(1),
  GroupID: z.string().min(1),
  Description: z.string().min(1),
  TotalAmount: z.number().nonnegative(),
  PaidByUserID: z.string().min(1),
  SplitType: SplitTypeSchema,
  SplitDetails: z.record(z.string(), z.number().nonnegative()),
  ReceiptDriveURL: z.string().default(''),
  AddedByUserID: z.string().min(1),
  Date: z.string(),
  IsDeleted: z.boolean().default(false),
});
export type Expense = z.infer<typeof ExpenseSchema>;

/**
 * Settlement payment record stored in the `Settlements` sheet.
 */
export const SettlementSchema = z.object({
  SettlementID: z.string().min(1),
  GroupID: z.string().min(1),
  PaidByUserID: z.string().min(1),
  PaidToUserID: z.string().min(1),
  Amount: z.number().positive(),
  Date: z.string(),
});
export type Settlement = z.infer<typeof SettlementSchema>;

/**
 * Full dataset payload returned by `getAllData`.
 */
export const AppDataSchema = z.object({
  users: z.array(UserSchema),
  groups: z.array(GroupSchema),
  expenses: z.array(ExpenseSchema),
  settlements: z.array(SettlementSchema),
});
export type AppData = z.infer<typeof AppDataSchema>;

/**
 * Registration form validation schema.
 */
export const RegisterInputSchema = z.object({
  displayName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(60),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._@-]{3,64}$/, 'Username must be 3-64 chars (letters, numbers, ., _, -, @)'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});
export type RegisterInput = z.infer<typeof RegisterInputSchema>;

/**
 * Login form validation schema.
 */
export const LoginInputSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;

/**
 * Group creation validation schema.
 */
export const CreateGroupInputSchema = z.object({
  groupName: z.string().trim().min(2, 'Group name must be at least 2 characters').max(80),
  memberUserIds: z.array(z.string().min(1)).min(1, 'Select at least one member'),
  createdBy: z.string().min(1),
});
export type CreateGroupInput = z.infer<typeof CreateGroupInputSchema>;

/**
 * Receipt upload payload sent alongside `addExpense`.
 */
export const ReceiptPayloadSchema = z.object({
  base64: z.string().min(1),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  fileName: z.string().min(1).max(120),
});
export type ReceiptPayload = z.infer<typeof ReceiptPayloadSchema>;

/**
 * Base Apps Script JSON envelope validator.
 */
export const ApiEnvelopeSchema = z.object({
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
});
