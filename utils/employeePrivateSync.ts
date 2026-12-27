import type { User } from '../types.js';

export const SENSITIVE_USER_FIELDS = [
  'grossSalary',
  'basicSalary',
  'housingAllowance',
  'otherAllowances',
  'fixedDeductions',
  'standardHours',
  'disableOvertime',
  'overtimeEligible',
  'disableDeductions',
  'iqamaNumber',
  'bankCode',
  'ibanNumber',
  'mobileNumber',
  'joiningDate',
  'leavingDate',
  'contractualMonthlyHours',
  'contractualDailyHours',
  'standardHoursUnit',
  'isOnLeave',
  'leaveStartDate',
  'leaveEndDate',
  'annualLeaveDays',
] as const;

export type SensitiveUserField = (typeof SENSITIVE_USER_FIELDS)[number];

export const SENSITIVE_USER_FIELD_SET = new Set<string>(SENSITIVE_USER_FIELDS);

export function splitUserFields(data: Record<string, any>): {
  publicData: Record<string, any>;
  privateData: Record<string, any>;
} {
  const publicData: Record<string, any> = {};
  const privateData: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (SENSITIVE_USER_FIELD_SET.has(key)) {
      privateData[key] = value;
    } else {
      publicData[key] = value;
    }
  }
  return { publicData, privateData };
}

export function mergePrivateIntoUser(
  uid: string,
  base: Record<string, any>,
  privateData?: Record<string, any> | null
): User {
  const merged: Record<string, any> = { ...base };
  if (privateData) {
    for (const key of SENSITIVE_USER_FIELDS) {
      if (key in privateData && privateData[key] !== undefined) {
        merged[key] = privateData[key];
      }
    }
  }
  return { id: uid, ...merged } as User;
}

export function privateValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface TransactionalUserSavePlan {
  /** Complete merged sensitive fields to persist into employee_private/{userId} */
  nextPrivateFields: Record<string, any>;
  /** Legacy sensitive field names on users/{userId} verified safe to delete in the same transaction */
  legacyFieldsToDelete: SensitiveUserField[];
  /** Legacy sensitive field names intentionally left untouched (e.g., missing/unverified) */
  legacyFieldsPreserved: SensitiveUserField[];
}

/**
 * Pure planner for transactional saveUser().
 *
 * Guarantees:
 *  - Existing employee_private values are preserved when omitted from incomingUser.
 *  - Existing legacy sensitive fields on users/{id} are carried into employee_private
 *    before deletion, so partial saves never lose un-migrated fields.
 *  - Explicit values in incomingUser (including 0, false, or null) intentionally update
 *    the corresponding field in employee_private.
 *  - No legacy field is scheduled for deletion unless its value (or intentional replacement)
 *    is present in nextPrivateFields.
 *  - Throws on cross-company ownership mismatch unless caller explicitly allows migration.
 */
export function buildTransactionalUserSavePlan(params: {
  userId: string;
  targetCompanyId: string;
  incomingUser: Partial<User>;
  existingUserData: Record<string, any> | null;
  existingPrivateData: Record<string, any> | null;
  allowCompanyMigration?: boolean;
}): TransactionalUserSavePlan {
  const {
    userId,
    targetCompanyId,
    incomingUser,
    existingUserData,
    existingPrivateData,
    allowCompanyMigration = false,
  } = params;

  const normalizedTargetCid = targetCompanyId.trim().toUpperCase();
  if (!normalizedTargetCid) {
    throw new Error('Target companyId is required to save employee data.');
  }

  const existingUserCid =
    existingUserData && typeof existingUserData.companyId === 'string'
      ? existingUserData.companyId.trim().toUpperCase()
      : '';
  const existingPrivCid =
    existingPrivateData && typeof existingPrivateData.companyId === 'string'
      ? existingPrivateData.companyId.trim().toUpperCase()
      : '';

  if (existingPrivateData?.userId && existingPrivateData.userId !== userId) {
    throw new Error(
      `OWNERSHIP_MISMATCH: employee_private/${userId} has mismatched userId "${existingPrivateData.userId}".`
    );
  }
  if (
    !allowCompanyMigration &&
    existingUserCid &&
    existingUserCid !== normalizedTargetCid
  ) {
    throw new Error(
      `OWNERSHIP_MISMATCH: users/${userId} belongs to company "${existingUserCid}", not "${normalizedTargetCid}".`
    );
  }
  if (
    !allowCompanyMigration &&
    existingPrivCid &&
    existingPrivCid !== normalizedTargetCid
  ) {
    throw new Error(
      `OWNERSHIP_MISMATCH: employee_private/${userId} belongs to company "${existingPrivCid}", not "${normalizedTargetCid}".`
    );
  }
  if (
    !allowCompanyMigration &&
    existingUserCid &&
    existingPrivCid &&
    existingUserCid !== existingPrivCid
  ) {
    throw new Error(
      `OWNERSHIP_MISMATCH: users/${userId} (${existingUserCid}) does not match employee_private/${userId} (${existingPrivCid}).`
    );
  }

  const { privateData: incomingPrivate } = splitUserFields(incomingUser as Record<string, any>);
  const nextPrivateFields: Record<string, any> = {};

  for (const field of SENSITIVE_USER_FIELDS) {
    const hasIncoming = field in incomingPrivate && incomingPrivate[field] !== undefined;
    const hasExistingPriv =
      existingPrivateData !== null &&
      field in existingPrivateData &&
      existingPrivateData[field] !== undefined;
    const hasLegacyUser =
      existingUserData !== null &&
      field in existingUserData &&
      existingUserData[field] !== undefined;

    if (hasIncoming) {
      if (field === 'grossSalary' || field === 'standardHours') {
        nextPrivateFields[field] = Number(incomingPrivate[field] || 0);
      } else {
        nextPrivateFields[field] = incomingPrivate[field];
      }
    } else if (hasExistingPriv) {
      nextPrivateFields[field] = existingPrivateData![field];
    } else if (hasLegacyUser) {
      nextPrivateFields[field] = existingUserData![field];
    }
  }

  const legacyFieldsToDelete: SensitiveUserField[] = [];
  const legacyFieldsPreserved: SensitiveUserField[] = [];

  if (existingUserData) {
    for (const field of SENSITIVE_USER_FIELDS) {
      if (!(field in existingUserData)) continue;
      const legacyVal = existingUserData[field];
      // Undefined/null placeholders with no real data can only be deleted if persisted or explicitly cleared
      const hasPersisted = field in nextPrivateFields && nextPrivateFields[field] !== undefined;
      if (hasPersisted) {
        const explicitlyReplaced = field in incomingPrivate && incomingPrivate[field] !== undefined;
        if (explicitlyReplaced || privateValuesEqual(legacyVal, nextPrivateFields[field])) {
          legacyFieldsToDelete.push(field);
        } else {
          // Existing private value differed from legacy value and wasn't explicitly replaced: keep legacy for safety
          legacyFieldsPreserved.push(field);
        }
      } else {
        legacyFieldsPreserved.push(field);
      }
    }
  }

  return {
    nextPrivateFields,
    legacyFieldsToDelete,
    legacyFieldsPreserved,
  };
}
