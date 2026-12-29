import {
  collection,
  addDoc,
  getDocs,
  query,
  where,
  orderBy,
  serverTimestamp,
  doc,
  getDoc,
  updateDoc,
  setDoc,
  deleteDoc,
  getDocFromCache,
  getDocFromServer,
  runTransaction,
  Timestamp,
  writeBatch,
  onSnapshot,
  Unsubscribe,
  deleteField
} from 'firebase/firestore';
import {
  signInWithEmailAndPassword,
  signInWithCustomToken,
  type UserCredential,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  getAuth,
  setPersistence,
  inMemoryPersistence,
  User as FirebaseUser,
  updatePassword
} from 'firebase/auth';
import { initializeApp, deleteApp } from 'firebase/app';
import { auth, db, firebaseConfig } from '../firebase';
import {
  SENSITIVE_USER_FIELDS,
  buildTransactionalUserSavePlan,
  mergePrivateIntoUser,
  splitUserFields,
} from '../utils/employeePrivateSync';
import {
  buildPayrollAdjustmentDocId,
  getFallbackPayrollPolicyForCompany,
  getPayrollPeriodForDate,
  monthNameToPeriodKey,
} from '../utils/payrollPeriod';
import {
  AppNotification,
  ApprovalRole,
  ApprovalWorkflow,
  AttendanceRecord,
  Broadcast,
  Company,
  EmployeeImportAudit,
  EmployeeRequest,
  EmployeeRequestType,
  Holiday,
  MaterialQuotation,
  MaterialRequest,
  MaterialRequestItem,
  MaterialRequestType,
  MonthlyReport,
  NotificationCapabilities,
  ApprovedLeaveEntry,
  PayrollAdjustmentInput,
  PayrollAdjustmentRecord,
  PayrollAuditLog,
  PayrollPeriodBounds,
  PayrollPeriodSnapshot,
  PayrollPolicy,
  PayrollPolicyVersion,
  Project,
  PushSubscriptionRecord,
  RequestAttachment,
  RequestCategory,
  RequestPriority,
  RotaShift,
  ShiftSchedule,
  SubscriptionRecord,
  User,
  WorkflowCategory,
  WorkflowStep
} from '../types';
import {
  INTERNAL_ABSAR_COMPANY_ID,
  INTERNAL_UNLIMITED_SEATS,
  canonicalCompanyCodeKey,
  getCompanyMembershipDocId,
  isInternalCompanySub,
  isSeatWithinLimit,
  normalizeCompanyCode,
  resolveMatchingCompanyId,
  seatLimitErrorMessage,
} from '../utils/saasPlans';
import { saasApi } from './saasApi';
import {
  applyCancellation,
  applyRequesterCorrectionResubmit,
  applyStepDecision,
  applyStepReturnForCorrection,
  buildDefaultWorkflowSeeds,
  buildRequestSequenceDocId,
  calculateMaterialTotalCost,
  canUserActOnRequest,
  canUserHandlePurchasing,
  canUserUploadMaterialQuotations,
  computeViewerUids,
  extractMaxSequenceNumber,
  formatLocalDateYmd,
  formatSequenceRequestCode,
  generateRequestCode,
  getUserAssignedProjects,
  initializeRequestStepsFromWorkflow,
  isValidMaterialDeliveryDate,
  MAX_MATERIAL_ATTACHMENTS,
  MAX_MATERIAL_ITEMS,
  MAX_MATERIAL_QUOTATIONS,
  parseLocalDateYmd,
  purchasingHandlersOf,
  resolveWorkflowForProject
} from '../utils/workflowEngine';
import {
  buildCancellationNotifications,
  buildDecisionNotifications,
  buildNewRequestNotifications,
  buildNewUserActivationNotifications,
  buildResubmittedForCorrectionNotifications,
  buildReturnForCorrectionNotifications,
  NotificationDispatchPlan
} from '../utils/notificationEngine';
import { ImportMode, ParsedEmployeeRow } from '../utils/employeeExcel';
import { addDays, resolveAutoClose, resolveAutoCloseOriginal, toYmd } from '../utils/workday';
import { hasWorkplaceFeatures } from '../utils/companyAccess';
import { isTablet } from '../utils/invite';
import { stopwatch } from '../utils/speed';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

const USERS = 'users';
const EMPLOYEE_PRIVATE = 'employee_private';
const ATTENDANCE = 'attendance';
const PROJECTS = 'projects';
const SHIFTS = 'shifts';
const ROTA_SHIFTS = 'rota_shifts';
const SETTINGS = 'settings';
const HOLIDAYS = 'holidays';
const BROADCASTS = 'broadcasts';
const PAYROLL_ADJUSTMENTS = 'payroll_adjustments';
const PAYROLL_POLICIES = 'payroll_policies';
const PAYROLL_POLICY_VERSIONS = 'payroll_policy_versions';
const PAYROLL_PERIODS = 'payroll_periods';
const PAYROLL_AUDIT_LOGS = 'payroll_audit_logs';
const COMPANIES = 'companies';
const APPROVAL_WORKFLOWS = 'approval_workflows';
const EMPLOYEE_REQUESTS = 'employee_requests';
const MATERIAL_REQUESTS = 'material_requests';
const REQUEST_SEQUENCES = 'request_sequences';
const NOTIFICATIONS = 'notifications';
const PUSH_SUBSCRIPTIONS = 'push_subscriptions';
const EMPLOYEE_IMPORT_AUDITS = 'employee_import_audits';
const COMPANY_MEMBERSHIPS = 'company_memberships';

const generateEphemeralPassword = (): string => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*';
  const length = 24;
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
};

class DataService {
  private currentUser: User | null = null;
  private loginInProgress = false;

  getCurrentUser() {
    return this.currentUser;
  }

  private ensureAdmin() {
    if (!this.currentUser || !auth.currentUser) {
      throw new Error("PERMISSION_DENIED: Active authenticated admin session required.");
    }
    const isSuperAdmin = this.currentUser.email === "kinan88m@gmail.com";
    if (this.currentUser.role !== 'admin' && !isSuperAdmin) {
      throw new Error("PERMISSION_DENIED: Admin privileges required.");
    }
  }

  private ensureAuth() {
    if (!this.currentUser || !auth.currentUser) {
      throw new Error("UNAUTHORIZED: Please sign in.");
    }
  }

  private getActiveCompanyPrefKey(uid: string): string {
    return `teamflow_active_company_${uid}`;
  }

  private setActiveCompanyPreference(uid: string, companyId: string) {
    try {
      sessionStorage.setItem(this.getActiveCompanyPrefKey(uid), normalizeCompanyCode(companyId));
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  private getActiveCompanyPreference(uid: string): string | null {
    try {
      return sessionStorage.getItem(this.getActiveCompanyPrefKey(uid));
    } catch {
      return null;
    }
  }

  private clearActiveCompanyPreference(uid?: string) {
    try {
      if (uid) sessionStorage.removeItem(this.getActiveCompanyPrefKey(uid));
    } catch {
      // Ignore storage errors
    }
  }

  private async fetchUserMemberships(uid: string): Promise<Array<Record<string, any>>> {
    try {
      const snap = await getDocs(
        query(collection(db, COMPANY_MEMBERSHIPS), where('userId', '==', uid))
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((m: any) => m.status === 'active' && m.companyId);
    } catch (err) {
      console.warn('[Non-fatal] Could not fetch company_memberships:', err);
      return [];
    }
  }

  private async fetchOwnedCompanyIds(uid: string): Promise<string[]> {
    try {
      const snap = await getDocs(
        query(collection(db, COMPANIES), where('ownerId', '==', uid))
      );
      return snap.docs.map((d) => normalizeCompanyCode(d.id)).filter(Boolean);
    } catch (err) {
      console.warn('[Non-fatal] Could not fetch owned companies:', err);
      return [];
    }
  }

  /** Both lookups answer with an empty list when they fail, so this never throws. */
  private fetchCompanyLinks(uid: string) {
    return Promise.all([this.fetchUserMemberships(uid), this.fetchOwnedCompanyIds(uid)]);
  }

  private async applyCompanyScopedSessionContext(
    user: User,
    requestedCompanyId?: string | null,
    /** Already on its way, so the person does not wait for it a second time. */
    companies?: ReturnType<DataService['fetchCompanyLinks']>
  ): Promise<{ user: User; matched: boolean; authorizedCompanies: string[] }> {
    // Firebase Authentication UID is authoritative. A legacy `id` property in
    // users/{uid} must never shadow it when we validate ownership/membership.
    const uid = auth.currentUser?.uid || user.id;
    if (user.id !== uid) {
      console.warn('[TeamFlow] Legacy user profile ID differs from Firebase Auth UID; using authenticated UID.');
      user = { ...user, id: uid };
    }
    const primaryCompanyId = normalizeCompanyCode(user.companyId || '');
    const primaryRole = user.role;
    const primaryWorkflowRoles = Array.isArray(user.workflowRoles) ? user.workflowRoles : [];
    const allowedFromDoc = Array.isArray(user.allowedCompanies)
      ? user.allowedCompanies.map((c) => normalizeCompanyCode(c)).filter(Boolean)
      : [];

    const [memberships, ownedIds] = await (companies || this.fetchCompanyLinks(uid));

    const membershipMap = new Map<string, Record<string, any>>();
    for (const m of memberships) {
      const cid = normalizeCompanyCode(m.companyId);
      if (cid) membershipMap.set(cid, m);
    }

    const authorizedSet = new Set<string>();
    if (primaryCompanyId) authorizedSet.add(primaryCompanyId);
    for (const cid of allowedFromDoc) authorizedSet.add(cid);
    for (const cid of membershipMap.keys()) authorizedSet.add(cid);
    for (const cid of ownedIds) authorizedSet.add(cid);
    const authorizedCompanies = Array.from(authorizedSet).filter(Boolean);

    if (requestedCompanyId) {
      // Collection queries can be denied by Firestore even for a legitimate new
      // owner. Verify the *specific* requested workspace by document ID instead
      // of silently treating a failed listing as "account not registered".
      const enteredCompanyId = normalizeCompanyCode(requestedCompanyId);
      const candidateIds = [
        ...authorizedCompanies,
        // SaaS identifiers are stored as TFCO-XXXXXX; support older login forms
        // that stripped the separator without changing Firestore document IDs.
        ...(enteredCompanyId.startsWith('TFCO') && !enteredCompanyId.startsWith('TFCO-')
          ? [`TFCO-${enteredCompanyId.slice(4)}`]
          : []),
      ];
      // Do not include an unverified typed ID as an exact-match candidate;
      // doing so would incorrectly prefer TFCODH06UW to TFCO-DH06UW.
      const matchedId = resolveMatchingCompanyId(requestedCompanyId, candidateIds) || enteredCompanyId;
      if (!matchedId || !uid) {
        return { user, matched: false, authorizedCompanies };
      }

      // The public company document only establishes the canonical code. It
      // does NOT grant access. Access must come from this user's trusted primary
      // profile, a matching ownerId, or a server-written active membership.
      let isOwnerOfTarget = ownedIds.includes(matchedId);
      let verifiedMembership = membershipMap.get(matchedId);
      let companyExists = false;
      try {
        // An authentication decision must use the server's authoritative company
        // record, never a possibly stale/missing document in the persistent
        // multi-tab Firestore cache. This previously produced a false
        // 'not registered' result immediately after PayPal provisioning.
        const membershipRef = doc(db, COMPANY_MEMBERSHIPS, getCompanyMembershipDocId(matchedId, uid));
        // Asked together with the company, because most employees need both answers
        const membershipRead = !verifiedMembership && !isOwnerOfTarget ? getDocFromServer(membershipRef) : null;
        membershipRead?.catch(() => {}); // reported below, and only when it is needed
        const companySnap = await getDocFromServer(doc(db, COMPANIES, matchedId));
        companyExists = companySnap.exists();
        if (companyExists && companySnap.data()?.ownerId === uid) {
          isOwnerOfTarget = true;
        }
        if (!verifiedMembership && !isOwnerOfTarget) {
          // Same rule for server-written membership records: cached absence is
          // not evidence that the buyer lacks company access.
          const membershipSnap = await (membershipRead || getDocFromServer(membershipRef));
          const m = membershipSnap.exists() ? membershipSnap.data() : null;
          if (m?.status === 'active' && m.userId === uid && m.companyId === matchedId) {
            verifiedMembership = { ...m, id: membershipSnap.id };
          }
        }
      } catch (err: any) {
        console.error('[TeamFlow login] Server-side Firestore lookup failed; this is NOT proof of a missing membership:', {
          companyId: matchedId,
          errorCode: err?.code || 'unknown',
          message: err?.message || String(err),
        });
        throw new Error(
          err?.code === 'unavailable'
            ? 'Cannot contact the company database. Please check your connection and retry.'
            : 'Unable to verify this company from the Firestore server. Please check the browser console for the failed database operation.'
        );
      }

      const isPrimaryMember = matchedId === primaryCompanyId &&
        !user.disabled && user.activationStatus !== 'pending';
      const verified = companyExists && (isPrimaryMember || isOwnerOfTarget || Boolean(verifiedMembership));
      if (!verified || user.disabled || user.activationStatus === 'pending') {
        // These diagnostics deliberately exclude emails, passwords, tokens and
        // private employee data. The user can distinguish an absent company
        // record from missing membership or a disabled account.
        console.warn('[TeamFlow login] Company-access verification rejected:', {
          enteredCompanyId,
          resolvedCompanyId: matchedId,
          primaryCompanyId,
          companyExists,
          isPrimaryMember,
          isOwner: isOwnerOfTarget,
          activeMembership: Boolean(verifiedMembership),
          disabled: Boolean(user.disabled),
          activationStatus: user.activationStatus || 'missing',
        });
        if (!companyExists) {
          throw new Error(`Company ID ${matchedId} was not found. Please check it carefully (for example the letter O versus the number 0) and try again.`);
        }
        if (user.disabled || user.activationStatus === 'pending') {
          throw new Error('This user account is not active. Please contact the company administrator.');
        }
        return { user, matched: false, authorizedCompanies };
      }

      authorizedSet.add(matchedId);
      const verifiedCompanies = Array.from(authorizedSet);
      const effectiveRole: User['role'] =
        isOwnerOfTarget || verifiedMembership?.role === 'admin'
          ? 'admin'
          : isPrimaryMember
            ? primaryRole
            : 'employee';
      const effectiveWorkflowRoles =
        Array.isArray(verifiedMembership?.workflowRoles) && verifiedMembership.workflowRoles.length > 0
          ? verifiedMembership.workflowRoles
          : isPrimaryMember
            ? primaryWorkflowRoles
            : effectiveRole === 'admin'
              ? ['admin', 'hr_manager', 'finance_manager', 'ceo']
              : [];

      const scoped: User = {
        ...user,
        companyId: matchedId,
        role: effectiveRole,
        workflowRoles: effectiveWorkflowRoles,
        allowedCompanies: verifiedCompanies,
      };
      return { user: scoped, matched: true, authorizedCompanies: verifiedCompanies };
    }

    // No explicit target company: keep primary (or first owned/member company if primary missing)
    const fallbackCompanyId = primaryCompanyId || authorizedCompanies[0] || '';
    const membership = fallbackCompanyId ? membershipMap.get(fallbackCompanyId) : undefined;
    const isOwnerOfTarget = fallbackCompanyId ? ownedIds.includes(fallbackCompanyId) : false;
    const effectiveRole: User['role'] =
      isOwnerOfTarget || membership?.role === 'admin'
        ? 'admin'
        : primaryRole;
    const scoped: User = {
      ...user,
      companyId: fallbackCompanyId,
      role: effectiveRole,
      allowedCompanies: authorizedCompanies,
    };
    return { user: scoped, matched: Boolean(fallbackCompanyId), authorizedCompanies };
  }

  private handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
    const errInfo: FirestoreErrorInfo = {
      error: error instanceof Error ? error.message : String(error),
      authInfo: {
        userId: auth.currentUser?.uid,
        email: auth.currentUser?.email,
        emailVerified: auth.currentUser?.emailVerified,
        isAnonymous: auth.currentUser?.isAnonymous,
        tenantId: auth.currentUser?.tenantId,
        providerInfo: (auth.currentUser?.providerData || []).map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })),
      },
      operationType,
      path,
    };
    console.error('Firestore Error:', JSON.stringify(errInfo));
    throw new Error(errInfo.error);
  }

  async testConnection(): Promise<boolean> {
    try {
      await getDocFromServer(doc(db, 'config', 'connection_check'));
      return true;
    } catch (error) {
      if (error instanceof Error && error.message.includes('the client is offline')) {
        console.error('Please check your Firebase configuration: client is offline.');
      }
      return false;
    }
  }

  /**
   * Deeply sanitizes an object to ensure it only contains Firestore-compatible primitives.
   * Prevents "Circular structure to JSON" errors by identifying plain objects vs class instances.
   */
  private sanitize(data: any): any {
    if (data === null || data === undefined) return data;
    
    const type = typeof data;
    if (type !== 'object') return data;
    
    // Pass through native safe types
    if (data instanceof Date || data instanceof Timestamp) return data;
    
    // Check for plain objects vs Class instances (like FieldValue or internal SDK objects)
    // We only want to recurse into plain objects/arrays.
    const proto = Object.getPrototypeOf(data);
    const isPlainObject = proto === null || proto === Object.prototype;

    if (Array.isArray(data)) {
      return data.map(v => this.sanitize(v));
    }

    if (!isPlainObject) {
      // This is a class instance (like FieldValue for serverTimestamp). Pass it through.
      return data;
    }

    const sanitized: any = {};
    for (const key in data) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        const val = this.sanitize(data[key]);
        if (val !== undefined) {
          sanitized[key] = val;
        }
      }
    }
    return sanitized;
  }

  /* 🔐 AUTHENTICATION */
  async verifyCompanyExists(companyId: string): Promise<boolean> {
    const cid = companyId.trim().toUpperCase();
    if (cid === 'ABSAR' || cid === '1' || cid === 'KOKO') {
      try {
        const snap = await getDoc(doc(db, COMPANIES, cid));
        if (!snap.exists()) {
          try {
            let defaultName = 'Corporate Group 1';
            if (cid === 'ABSAR') {
              defaultName = 'Absar Alomran Construction Co.';
            } else if (cid === 'KOKO') {
              defaultName = 'KIKI';
            }
            await setDoc(doc(db, COMPANIES, cid), {
              id: cid,
              name: defaultName,
              createdAt: new Date()
            });
          } catch (e) {
            console.error("Failed to seed default company (non-fatal):", e);
          }
        }
      } catch (e: any) {
        console.warn("Permission restricted when accessing default company (non-fatal fallback):", e);
      }
      return true;
    }

    try {
      const snap = await getDoc(doc(db, COMPANIES, cid));
      return snap.exists();
    } catch (e: any) {
      if (e.code === 'permission-denied' || e.message?.toLowerCase().includes('permission')) {
        console.warn("Permission denied checking companyId; falling back to allowing access.", e);
        return true; // Graceful fallback
      }
      throw e;
    }
  }

  async registerCompany(companyId: string, companyName: string, ownerId?: string): Promise<void> {
    const cid = companyId.trim().toUpperCase();
    const snap = await getDoc(doc(db, COMPANIES, cid));
    if (snap.exists()) {
      throw new Error(`Company ID "${cid}" is already registered. Please choose another.`);
    }
    if (!ownerId) {
      return;
    }
    await setDoc(doc(db, COMPANIES, cid), {
      id: cid,
      name: companyName.trim(),
      companyName: companyName.trim(),
      ownerId,
      employeeCount: 1,
      createdAt: new Date(),
      updatedAt: new Date()
    });
  }

  async signUp(
    companyId: string,
    email: string,
    password: string,
    name: string,
    employeeId: string,
    department: string,
    isNewCompany: boolean,
    companyName?: string
  ): Promise<User> {
    const cid = companyId.trim().toUpperCase();
    const normalizedEmail = email.trim().toLowerCase();

    if (isNewCompany) {
      throw new Error(
        'Commercial company registration is completed through TeamFlow checkout after verified PayPal payment. Please visit #/get-started to create a new company workspace.'
      );
    } else {
      const company = await this.getCompanyDetails(cid);
      if (!company) {
        throw new Error(`Company ID "${cid}" does not exist. Please verify with your HR or Admin.`);
      }
    }

    // Get company details for the profile
    let finalCompanyName = companyName?.trim() || 'Corporate';
    if (!isNewCompany) {
      if (cid === 'ABSAR') {
        finalCompanyName = 'Absar Alomran Co.';
      } else if (cid === 'KOKO') {
        finalCompanyName = 'KIKI';
      }
      try {
        const compSnap = await getDoc(doc(db, COMPANIES, cid));
        if (compSnap.exists()) {
          finalCompanyName = compSnap.data()?.name || finalCompanyName;
        }
      } catch (e: any) {
        console.warn("Permission restricted when fetching company details; using fallback name.", e);
      }
    }

    // Create Auth User first so Firestore rules see an authenticated caller
    const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
    const uid = cred.user.uid;

    // For a new company founder, create the company doc (with ownerId = uid)
    // BEFORE creating users/{uid} with role = 'admin', so rules can verify ownership atomically.
    if (isNewCompany && companyName) {
      await setDoc(doc(db, COMPANIES, cid), {
        id: cid,
        name: companyName.trim(),
        companyName: companyName.trim(),
        ownerId: uid,
        employeeCount: 1,
        createdAt: new Date(),
        updatedAt: new Date()
      });
    }

    const isPendingJoin = !isNewCompany;
    const publicProfile: Record<string, any> = {
      email: normalizedEmail,
      name: name.trim(),
      employeeId: employeeId.trim(),
      department: department.trim() || 'Operations',
      role: isNewCompany ? 'admin' : 'employee',
      disabled: isPendingJoin,
      activationStatus: isPendingJoin ? 'pending' : 'active',
      company: finalCompanyName,
      companyId: cid,
      avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=random`
    };
    const privateProfile: Record<string, any> = {
      userId: uid,
      companyId: cid,
      grossSalary: 0,
      standardHours: 8,
      disableOvertime: true,
      disableDeductions: false,
      isOnLeave: false,
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, USERS, uid), this.sanitize(publicProfile));
    await setDoc(doc(db, EMPLOYEE_PRIVATE, uid), this.sanitize(privateProfile));

    if (!isNewCompany) {
      await this.incrementEmployeeCount(cid, 1);
    }

    const user: User = mergePrivateIntoUser(uid, publicProfile, {
      grossSalary: 0,
      standardHours: 8,
      disableOvertime: true,
      disableDeductions: false,
      isOnLeave: false,
    });
    this.currentUser = user;

    if (isPendingJoin) {
      try {
        const staff = await this.getCompanyStaffDirectory({ adminsOnly: true });
        const plans = buildNewUserActivationNotifications(user, staff);
        await this.persistAndDispatchNotificationPlans(plans, cid, user);
      } catch (notifErr) {
        console.warn('[Non-fatal] Failed notifying admins of pending signup:', notifErr);
      }
    }

    return user;
  }

  async login(companyId: string, email: string, password: string): Promise<User> {
    const cleanEmail = email.trim().toLowerCase();
    return this.openSession(companyId, cleanEmail, () => signInWithEmailAndPassword(auth, cleanEmail, password));
  }

  /** Signing in on a computer after saying yes on the phone. The same company checks apply. */
  async loginWithToken(companyId: string, token: string): Promise<User> {
    return this.openSession(companyId, '', () => signInWithCustomToken(auth, token));
  }

  private async openSession(companyId: string, email: string, signIn: () => Promise<UserCredential>): Promise<User> {
    // Firebase onAuthStateChanged fires immediately after signInWithEmailAndPassword,
    // before we've checked which company the user requested. Without this guard,
    // initAuth can display an admin session even after login rejects membership.
    this.loginInProgress = true;
    let signedInForAttempt = false;
    try {
      const providedCompanyId = normalizeCompanyCode(companyId);
      const watch = stopwatch();
      const cred = await signIn();
      signedInForAttempt = true;
      watch.step('password');
      // Do not validate a freshly signed-in customer against a stale cached
      // profile, especially when it was just provisioned via the Admin SDK.
      // Everything that does not depend on another answer is asked for at the same time.
      const privateProfile = this.fetchOwnPrivateProfile(cred.user.uid);
      const companyLinks = this.fetchCompanyLinks(cred.user.uid);
      const snap = await getDocFromServer(doc(db, USERS, cred.user.uid));
      if (!snap.exists()) {
        // Allow recovery if this user owns a company doc directly
        const ownedIds = await this.fetchOwnedCompanyIds(cred.user.uid);
        const matchedOwned = resolveMatchingCompanyId(providedCompanyId, ownedIds);
        if (!matchedOwned) {
          await signOut(auth);
          throw new Error('User profile missing in Firestore. Please contact support.');
        }
        await signOut(auth);
        throw new Error(
          `Your workspace ${matchedOwned} exists, but your admin profile is still being finalized. Please contact support or retry in a moment.`
        );
      }
      const data = snap.data();
      watch.step('profile');

      const privateData = await privateProfile;
      const baseUser: User = mergePrivateIntoUser(
        cred.user.uid,
        { email: cred.user.email || email, ...data },
        privateData
      );

      // Match hyphenated or hyphenless Company ID (e.g. TFCODH06UW -> TFCO-DH06UW)
      // across primary companyId, allowedCompanies, active company_memberships, and owned companies.
      const { user: scopedUser, matched, authorizedCompanies } =
        await this.applyCompanyScopedSessionContext(baseUser, providedCompanyId, companyLinks);

      if (authorizedCompanies.length === 0) {
        await signOut(auth);
        throw new Error(
          'This account is missing a company assignment. Please contact your administrator to migrate your profile before signing in.'
        );
      }

      if (!matched) {
        await signOut(auth);
        throw new Error(`The account ${email} is not registered with company ID ${companyId}.`);
      }

      // First sign-in after an invite: the staff list stops showing them as invited
      if (data.invitedAt && !data.joinedAt) {
        // Not waited for: Firestore keeps it and sends it, and the person is already welcome
        void updateDoc(doc(db, USERS, cred.user.uid), { joinedAt: new Date().toISOString() }).catch((err) =>
          console.warn('[Non-fatal] First sign-in was not recorded:', err)
        );
      }

      // The company was read from the server a moment ago to check access, so its name is already here
      const resolvedUser = await this.resolveAndCorrectCompanyName(scopedUser, true);
      this.setActiveCompanyPreference(cred.user.uid, resolvedUser.companyId || '');
      this.currentUser = resolvedUser;
      watch.step('company');
      watch.save();
      return resolvedUser;

    } catch (error) {
      if (signedInForAttempt) {
        this.currentUser = null;
        await signOut(auth).catch(() => {});
      }
      throw error;
    } finally {
      this.loginInProgress = false;
    }
  }

  async requestPasswordResetOrActivation(email: string, companyId?: string): Promise<string> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) throw new Error('Please enter your email address.');
    try {
      const serverRes = await saasApi.requestActivation({
        email: cleanEmail,
        companyId: companyId ? normalizeCompanyCode(companyId) : undefined,
      });
      if (!serverRes.emailDelivered && serverRes.useClientResetFallback) {
        try {
          await sendPasswordResetEmail(auth, cleanEmail);
        } catch {
          // Keep generic response so account existence is never leaked
        }
      }
      return serverRes.message;
    } catch {
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
      } catch {
        // Keep generic response so account existence is never leaked
      }
      return 'If an account exists for that email address, a secure password-setup link has been sent. Please check your inbox and spam folder.';
    }
  }

  private async fetchOwnPrivateProfile(uid: string): Promise<Record<string, any> | null> {
    try {
      const privSnap = await getDoc(doc(db, EMPLOYEE_PRIVATE, uid));
      return privSnap.exists() ? (privSnap.data() as Record<string, any>) : null;
    } catch (err) {
      console.warn('[Non-fatal] Could not fetch employee_private profile:', err);
      return null;
    }
  }

  async adminCreateUser(
    userData: Partial<User>,
    password: string,
    options?: {
      skipViewerSync?: boolean;
      sendPasswordSetupEmail?: boolean;
      onInvitationResult?: (sent: boolean, errMsg?: string) => void;
    }
  ) {
    this.ensureAdmin();
    if (this.currentUser?.disabled || this.currentUser?.activationStatus === 'pending') {
      throw new Error('PERMISSION_DENIED: Active administrator account required.');
    }

    const companyId = (this.currentUser?.companyId || 'ABSAR').trim().toUpperCase();
    const normalizedEmail = (userData.email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      throw new Error('Employee email is required.');
    }

    // Pre-check if user already exists in Firestore under this company
    const q = query(
      collection(db, USERS),
      where('companyId', '==', companyId),
      where('email', '==', normalizedEmail)
    );
    const querySnap = await getDocs(q);
    if (!querySnap.empty) {
      throw new Error(`The employee with email "${normalizedEmail}" is already registered in your company.`);
    }

    // Commercial companies MUST create active users via the server-authoritative atomic seat endpoint
    // (Firestore rules independently block direct client active-user creation for non-internal companies).
    const isInternalCompany =
      companyId === INTERNAL_ABSAR_COMPANY_ID ||
      isInternalCompanySub(companyId, await this.getCompanySubscription(companyId));
    if (!isInternalCompany) {
      const serverResult = await saasApi.adminCreateUser({
        companyId,
        userData: {
          ...userData,
          email: normalizedEmail,
          company: this.currentUser?.company || companyId,
          companyId,
        },
        password,
        sendPasswordSetupEmail: Boolean(options?.sendPasswordSetupEmail),
      });
      if (options?.sendPasswordSetupEmail) {
        options.onInvitationResult?.(serverResult.invitationSent, serverResult.invitationError);
      }
      if (!options?.skipViewerSync) {
        await this.syncOpenRequestsViewerUids(companyId);
      }
      return serverResult.uid;
    }

    const appName = `AdminUserCreator-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const secondaryApp = initializeApp(firebaseConfig, appName);
    const secondaryAuth = getAuth(secondaryApp);

    try {
      await setPersistence(secondaryAuth, inMemoryPersistence);
      const cred = await createUserWithEmailAndPassword(secondaryAuth, normalizedEmail, password);
      const uid = cred.user.uid;

      const normalizedIban = userData.ibanNumber
        ? String(userData.ibanNumber).replace(/\s+/g, '').toUpperCase()
        : undefined;
      const normalizedBankCode = userData.bankCode
        ? String(userData.bankCode).trim().toUpperCase()
        : undefined;
      const normalizedIqama = userData.iqamaNumber
        ? String(userData.iqamaNumber).trim()
        : undefined;

      const cleanManagerId = (userData.managerId || '').trim();
      const cleanManagerName = (userData.managerName || '').trim();
      const cleanMobile = (userData.mobileNumber || '').trim();
      const cleanJobTitle = (userData.jobTitle || '').trim();
      const cleanJoiningDate = (userData.joiningDate || '').trim();

      const userProfile: Record<string, any> = {
        name: userData.name || 'New Staff',
        email: normalizedEmail,
        employeeId: userData.employeeId || 'Pending',
        department: userData.department || 'Operations',
        role: userData.role || 'employee',
        workflowRoles: Array.isArray(userData.workflowRoles) ? Array.from(new Set(userData.workflowRoles)) : [],
        disabled: userData.disabled ?? false,
        activationStatus: (userData.disabled ? 'suspended' : 'active') as 'active' | 'suspended',
        company: this.currentUser?.company || 'Absar Alomran Co.',
        companyId: companyId,
        avatar: userData.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(userData.name || 'User')}&background=random`
      };

      if (cleanManagerId) {
        userProfile.managerId = cleanManagerId;
        if (cleanManagerName) userProfile.managerName = cleanManagerName;
      }
      if (cleanJobTitle) userProfile.jobTitle = cleanJobTitle;

      const privateProfile: Record<string, any> = {
        userId: uid,
        companyId,
        grossSalary: Number(userData.grossSalary || 0),
        standardHours: Number(userData.standardHours || 0),
        disableOvertime: userData.disableOvertime ?? true,
        disableDeductions: userData.disableDeductions ?? false,
        isOnLeave: userData.isOnLeave ?? false,
        leaveStartDate: userData.leaveStartDate || null,
        leaveEndDate: userData.leaveEndDate || null,
        basicSalary: userData.basicSalary !== undefined && userData.basicSalary !== null ? Number(userData.basicSalary) : 0,
        housingAllowance: userData.housingAllowance !== undefined && userData.housingAllowance !== null ? Number(userData.housingAllowance) : 0,
        otherAllowances: userData.otherAllowances !== undefined && userData.otherAllowances !== null ? Number(userData.otherAllowances) : 0,
        fixedDeductions: userData.fixedDeductions !== undefined && userData.fixedDeductions !== null ? Number(userData.fixedDeductions) : 0,
        updatedAt: serverTimestamp(),
      };
      if (cleanMobile) privateProfile.mobileNumber = cleanMobile;
      if (cleanJoiningDate) privateProfile.joiningDate = cleanJoiningDate;
      if (normalizedIqama) privateProfile.iqamaNumber = normalizedIqama;
      if (normalizedBankCode) privateProfile.bankCode = normalizedBankCode;
      if (normalizedIban) privateProfile.ibanNumber = normalizedIban;

      await setDoc(doc(db, USERS, uid), this.sanitize(userProfile));
      await setDoc(doc(db, EMPLOYEE_PRIVATE, uid), this.sanitize(privateProfile));
      await this.incrementEmployeeCount(companyId, 1);
      if (!options?.skipViewerSync) {
        await this.syncOpenRequestsViewerUids(companyId);
      }

      if (options?.sendPasswordSetupEmail) {
        try {
          await sendPasswordResetEmail(secondaryAuth, normalizedEmail);
          options.onInvitationResult?.(true);
        } catch (inviteErr: any) {
          options.onInvitationResult?.(false, inviteErr?.message || 'Failed to send setup email');
        }
      }

      return uid;
    } catch (error: any) {
      if (error.code === 'auth/email-already-in-use') {
        throw new Error(`The email address "${normalizedEmail}" is already registered in the system. Please use a different email address, or have the user log in and link their account to your Company ID: ${companyId}`);
      }
      throw error;
    } finally {
      await deleteApp(secondaryApp);
    }
  }

  async bulkCreateEmployees(
    entries: Array<{ rowNumber: number; userData: Partial<User>; password: string }>,
    onProgress?: (completed: number, total: number) => void
  ): Promise<{
    createdCount: number;
    createdIds: string[];
    failed: Array<{ rowNumber: number; email: string; name: string; error: string }>;
  }> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || 'ABSAR').trim().toUpperCase();
    const createdIds: string[] = [];
    const failed: Array<{ rowNumber: number; email: string; name: string; error: string }> = [];

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      try {
        const uid = await this.adminCreateUser(entry.userData, entry.password, { skipViewerSync: true });
        createdIds.push(uid);
      } catch (err: any) {
        failed.push({
          rowNumber: entry.rowNumber,
          email: entry.userData.email || '',
          name: entry.userData.name || '',
          error: err?.message || 'Failed to create user'
        });
      }
      onProgress?.(i + 1, entries.length);
    }

    if (createdIds.length > 0) {
      await this.syncOpenRequestsViewerUids(companyId);
    }

    return {
      createdCount: createdIds.length,
      createdIds,
      failed
    };
  }

  async recordEmployeeImportAudit(entry: Omit<EmployeeImportAudit, 'id' | 'createdAt'>): Promise<string> {
    this.ensureAdmin();
    const ref = await addDoc(
      collection(db, EMPLOYEE_IMPORT_AUDITS),
      this.sanitize({
        ...entry,
        createdAt: serverTimestamp(),
      })
    );
    return ref.id;
  }

  async getEmployeeImportAudits(): Promise<EmployeeImportAudit[]> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    const snap = await getDocs(
      query(collection(db, EMPLOYEE_IMPORT_AUDITS), where('companyId', '==', companyId))
    );
    return snap.docs
      .map((d) => {
        const data = d.data() as any;
        return {
          id: d.id,
          companyId: data.companyId || companyId,
          adminUid: data.adminUid || '',
          adminName: data.adminName || '',
          adminEmail: data.adminEmail || '',
          mode: data.mode === 'update_existing' ? 'update_existing' : 'add_only',
          fileName: data.fileName || '',
          totalRows: Number(data.totalRows || 0),
          createdCount: Number(data.createdCount || 0),
          updatedCount: Number(data.updatedCount || 0),
          skippedCount: Number(data.skippedCount || 0),
          failedCount: Number(data.failedCount || 0),
          invitationsSentCount: Number(data.invitationsSentCount || 0),
          createdAt: this.convertToDate(data.createdAt) || new Date(),
        } as EmployeeImportAudit;
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async bulkImportEmployees(options: {
    rows: ParsedEmployeeRow[];
    mode: ImportMode;
    fileName: string;
    totalRowsInFile?: number;
    skippedCount: number;
    sendInvitations?: boolean;
    onProgress?: (completed: number, total: number) => void;
  }): Promise<{
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    invitationsSentCount: number;
    invitationsFailedCount: number;
    succeededRowNumbers: number[];
    failed: Array<{ rowNumber: number; employeeId: string; email: string; name: string; action: string; error: string }>;
    auditRecorded: boolean;
  }> {
    this.ensureAdmin();
    const adminUser = this.currentUser!;
    if (adminUser.disabled || adminUser.activationStatus === 'pending') {
      throw new Error('PERMISSION_DENIED: Only active company administrators can import employees.');
    }

    const companyId = (adminUser.companyId || '').trim().toUpperCase();
    if (!companyId) {
      throw new Error('PERMISSION_DENIED: No active company context selected.');
    }

    const actionableRows = (options.rows || []).filter(
      (r) => r.valid && (r.action === 'create' || r.action === 'update')
    );

    const liveCompanyUsers = await this.getCompanyStaffDirectory();
    const liveByEmail = new Map<string, User>();
    const liveByEmpId = new Map<string, User>();
    for (const u of liveCompanyUsers) {
      if (u.email) liveByEmail.set(u.email.trim().toLowerCase(), u);
      if (u.employeeId) liveByEmpId.set(u.employeeId.trim().toLowerCase(), u);
    }

    let createdCount = 0;
    let updatedCount = 0;
    let invitationsSentCount = 0;
    let invitationsFailedCount = 0;
    const succeededRowNumbers: number[] = [];
    const failed: Array<{
      rowNumber: number;
      employeeId: string;
      email: string;
      name: string;
      action: string;
      error: string;
    }> = [];

    for (let i = 0; i < actionableRows.length; i++) {
      const row = actionableRows[i];
      const empId = (row.userData.employeeId || row.raw.employeeId || '').trim();
      const email = (row.userData.email || row.raw.email || '').trim().toLowerCase();
      const name = (row.userData.name || row.raw.name || '').trim();

      try {
        if (row.action === 'create') {
          if (email && liveByEmail.has(email)) {
            throw new Error(`Duplicate employee email "${email}" already exists in company ${companyId}.`);
          }
          if (empId && liveByEmpId.has(empId.toLowerCase())) {
            throw new Error(`Duplicate Employee ID "${empId}" already exists in company ${companyId}.`);
          }

          // Enforce safe defaults: no admin privileges or workflow roles granted via import
          const safeNewUser: Partial<User> = {
            ...row.userData,
            email,
            name,
            employeeId: empId,
            companyId,
            company: adminUser.company,
            role: 'employee',
            workflowRoles: [],
          };

          const uid = await this.adminCreateUser(safeNewUser, generateEphemeralPassword(), {
            skipViewerSync: true,
            sendPasswordSetupEmail: Boolean(options.sendInvitations),
            onInvitationResult: (sent) => {
              if (sent) invitationsSentCount++;
              else invitationsFailedCount++;
            },
          });

          if (Array.isArray(row.assignedProjectIds) && row.assignedProjectIds.length > 0) {
            await this.syncUserProjects(uid, row.assignedProjectIds);
          }
          if (row.assignedShiftId) {
            await this.syncUserShift(uid, row.assignedShiftId);
          }

          const createdRecord = { ...(safeNewUser as User), id: uid };
          if (email) liveByEmail.set(email, createdRecord);
          if (empId) liveByEmpId.set(empId.toLowerCase(), createdRecord);

          createdCount++;
          succeededRowNumbers.push(row.rowNumber);
        } else if (row.action === 'update' && row.existingUserId) {
          const existingSnap = await getDoc(doc(db, USERS, row.existingUserId));
          if (!existingSnap.exists()) {
            throw new Error(`Target employee profile (${row.existingUserId}) no longer exists.`);
          }
          const targetData = existingSnap.data() as Partial<User>;
          if ((targetData.companyId || '').trim().toUpperCase() !== companyId) {
            throw new Error('PERMISSION_DENIED: Cannot update an employee outside your company.');
          }

          const publicPayload: Record<string, any> = {};
          const privatePayload: Record<string, any> = {};
          const u = row.updatePayload?.updates || {};
          // Never modify role, workflowRoles, employeeId, email, or companyId on update
          if (u.name !== undefined) publicPayload.name = u.name;
          if (u.department !== undefined) publicPayload.department = u.department;
          if (u.jobTitle !== undefined) publicPayload.jobTitle = u.jobTitle;
          if (u.managerId !== undefined) {
            publicPayload.managerId = u.managerId;
            publicPayload.managerName = u.managerName || '';
          }
          if (u.disabled !== undefined) publicPayload.disabled = u.disabled;
          if (u.activationStatus !== undefined) publicPayload.activationStatus = u.activationStatus;

          if (u.mobileNumber !== undefined) privatePayload.mobileNumber = u.mobileNumber;
          if (u.joiningDate !== undefined) privatePayload.joiningDate = u.joiningDate;

          for (const fieldToClear of row.updatePayload?.clearFields || []) {
            if (fieldToClear === 'mobileNumber') {
              privatePayload.mobileNumber = deleteField();
              if ('mobileNumber' in targetData) publicPayload.mobileNumber = deleteField();
            }
            if (fieldToClear === 'jobTitle') publicPayload.jobTitle = deleteField();
            if (fieldToClear === 'joiningDate') {
              privatePayload.joiningDate = deleteField();
              if ('joiningDate' in targetData) publicPayload.joiningDate = deleteField();
            }
            if (fieldToClear === 'reportingManager') {
              publicPayload.managerId = deleteField();
              publicPayload.managerName = deleteField();
            }
          }

          if (Object.keys(privatePayload).length > 0) {
            await setDoc(
              doc(db, EMPLOYEE_PRIVATE, row.existingUserId),
              this.sanitize({
                userId: row.existingUserId,
                companyId,
                ...privatePayload,
                updatedAt: serverTimestamp(),
              }),
              { merge: true }
            );
          }

          if (Object.keys(publicPayload).length > 0) {
            const hasStatusChange =
              publicPayload.disabled !== undefined || publicPayload.activationStatus !== undefined;
            const isInternalCompany =
              companyId === INTERNAL_ABSAR_COMPANY_ID ||
              isInternalCompanySub(companyId, await this.getCompanySubscription(companyId));
            if (hasStatusChange && !isInternalCompany) {
              await saasApi.adminSetUserStatus({
                companyId,
                userId: row.existingUserId,
                disabled: publicPayload.disabled,
                activationStatus: publicPayload.activationStatus,
              });
              delete publicPayload.disabled;
              delete publicPayload.activationStatus;
            }
            if (Object.keys(publicPayload).length > 0) {
              await updateDoc(doc(db, USERS, row.existingUserId), this.sanitize(publicPayload));
            }
          }

          if (row.assignedProjectIds !== undefined) {
            await this.syncUserProjects(row.existingUserId, row.assignedProjectIds);
          }
          if (row.assignedShiftId !== undefined) {
            await this.syncUserShift(row.existingUserId, row.assignedShiftId);
          }

          updatedCount++;
          succeededRowNumbers.push(row.rowNumber);
        }
      } catch (err: any) {
        failed.push({
          rowNumber: row.rowNumber,
          employeeId: empId,
          email,
          name,
          action: row.action,
          error: err?.message || 'Import operation failed',
        });
      }

      options.onProgress?.(i + 1, actionableRows.length);
    }

    if (createdCount > 0 || updatedCount > 0) {
      await this.syncOpenRequestsViewerUids(companyId);
    }

    let auditRecorded = false;
    try {
      await this.recordEmployeeImportAudit({
        companyId,
        adminUid: adminUser.id,
        adminName: adminUser.name || adminUser.email,
        adminEmail: adminUser.email,
        mode: options.mode,
        fileName: (options.fileName || 'upload.xlsx').slice(0, 255),
        totalRows: options.totalRowsInFile ?? actionableRows.length + options.skippedCount,
        createdCount,
        updatedCount,
        skippedCount: options.skippedCount,
        failedCount: failed.length,
        invitationsSentCount,
      });
      auditRecorded = true;
    } catch (auditErr) {
      console.warn('[Non-fatal] Failed recording employee import audit:', auditErr);
    }

    return {
      createdCount,
      updatedCount,
      skippedCount: options.skippedCount,
      invitationsSentCount,
      invitationsFailedCount,
      succeededRowNumbers,
      failed,
      auditRecorded,
    };
  }

  async resolveAndCorrectCompanyName(user: User, justRead = false): Promise<User> {
    if (!user || !user.companyId) return user;
    const cid = user.companyId.trim().toUpperCase();
    
    // 1. Establish initial fallback based on the company ID
    let resolvedName = user.company || '';
    if (cid === 'ABSAR') {
      resolvedName = resolvedName || 'Absar Alomran Co.';
    } else if (cid === '1') {
      resolvedName = resolvedName || 'Corporate Group 1';
    }

    // 2. Try fetching the real company name from the DB in an isolated try-catch so permission errors don't crash fallback assignments
    try {
      const ref = doc(db, COMPANIES, cid);
      const compSnap = justRead ? await getDocFromCache(ref).catch(() => getDoc(ref)) : await getDoc(ref);
      if (compSnap.exists()) {
        const dbName = compSnap.data()?.name;
        if (dbName) {
          resolvedName = dbName;
        }
      }
    } catch (e: any) {
      console.warn(`[Non-fatal] Could not fetch COMPANIES collection for "${cid}" due to restriction or lack of doc:`, e);
    }

    // Company names are sourced from companies/{id}; authentication must never
    // create/overwrite company records from an old cached user profile.
    // Missing provisioning records are repaired only by the authenticated
    // platform-owner repair endpoint (Admin SDK), not during normal login.

    // 4. If resolvedName is still empty, or has generic 'Corporate' values, apply a fallback
    const nameLower = resolvedName.trim().toLowerCase();
    const isGeneric = !resolvedName || 
                      nameLower === 'corporate' || 
                      nameLower === 'corporate group 1' || 
                      nameLower === 'corporate ' || 
                      nameLower === 'corporate group';
                      
    if (isGeneric) {
      if (cid === 'ABSAR') {
        resolvedName = 'Absar Alomran Co.';
      } else if (cid === '1') {
        resolvedName = 'Corporate Group 1';
      } else {
        // Fallback to formatted company ID (e.g. "Google Corp" or "Absar Corp")
        resolvedName = cid.charAt(0) + cid.slice(1).toLowerCase() + ' Corp';
      }
    }

    // Keep the display name local to the active company session. In a
    // multi-company account users/{uid}.company is the PRIMARY company name;
    // writing the selected company's name there corrupts that primary context.
    if (resolvedName && user.company !== resolvedName) {
      user.company = resolvedName;
    }

    return user;
  }

  initAuth(onUser: (user: User | null) => void): () => void {
    let disposed = false;
    const open = async (fbUser: FirebaseUser | null): Promise<void> => {
      if (disposed || this.loginInProgress || (fbUser && auth.currentUser?.uid !== fbUser.uid)) return;
      if (!fbUser) {
        const prevUid = this.currentUser?.id;
        this.currentUser = null;
        // Always clear stale cached profile when Firebase Auth has no live session
        localStorage.removeItem('last_known_user');
        this.clearActiveCompanyPreference(prevUid);
        onUser(null);
        return;
      }
      try {
        const privateProfile = this.fetchOwnPrivateProfile(fbUser.uid);
        const companyLinks = this.fetchCompanyLinks(fbUser.uid);
        const snap = await getDoc(doc(db, USERS, fbUser.uid));
        if (!snap.exists()) {
          this.currentUser = null;
          localStorage.removeItem('last_known_user');
          onUser(null);
          return;
        }
        const privateData = await privateProfile;
        const baseUser = mergePrivateIntoUser(
          fbUser.uid,
          { email: fbUser.email || '', ...snap.data() },
          privateData
        );

        // Re-validate any remembered active company strictly against Firestore ownership/memberships
        const preferredCompanyId = this.getActiveCompanyPreference(fbUser.uid);
        const context = await this.applyCompanyScopedSessionContext(
          baseUser,
          preferredCompanyId || undefined,
          companyLinks
        );
        // A remembered company is not a trusted authorization. When its
        // ownership/membership no longer verifies, clear the preference and
        // restore the primary user profile instead of displaying the rejected
        // company as an authenticated workspace.
        let scopedUser = context.user;
        if (preferredCompanyId && !context.matched) {
          this.clearActiveCompanyPreference(fbUser.uid);
          const fallback = await this.applyCompanyScopedSessionContext(
            baseUser,
            baseUser.companyId || undefined
          );
          if (!fallback.matched) {
            this.currentUser = null;
            onUser(null);
            return;
          }
          scopedUser = fallback.user;
        }

        const resolvedUser = await this.resolveAndCorrectCompanyName(scopedUser);
        if (disposed || this.loginInProgress || auth.currentUser?.uid !== fbUser.uid) return;
        this.currentUser = resolvedUser;
        if (resolvedUser.companyId) {
          this.setActiveCompanyPreference(fbUser.uid, resolvedUser.companyId);
        }

        const isAccountBlocked = Boolean(this.currentUser.disabled) || this.currentUser.activationStatus === 'pending';
        // Companies with the workplace features run this as soon as the app is open (App.tsx), so nobody waits for it
        if (!isAccountBlocked && !hasWorkplaceFeatures(this.currentUser.companyId)) {
          try {
            if (this.currentUser.role === 'admin') {
              await this.processAllAutoClosures();
            } else {
              await this.processAutoClosures(fbUser.uid);
            }
          } catch (e) {
            console.error("Auth init auto-close error:", e);
          }
        }

        // An explicit login may have begun while this async callback was reading
        // Firestore. Never overwrite its more recent, validated session.
        if (disposed || this.loginInProgress || auth.currentUser?.uid !== fbUser.uid) return;
        onUser(this.currentUser);
      } catch (err: any) {
        if (disposed || this.loginInProgress) return;
        // No connection is not signed out: keep the opening screen and try again
        if (err?.code === 'unavailable' && !this.currentUser) {
          setTimeout(() => void open(fbUser), 3000);
          return;
        }
        console.error("Auth init error:", err);
        // Never fabricate an authenticated/admin session from stale localStorage!
        this.currentUser = null;
        localStorage.removeItem('last_known_user');
        onUser(null);
      }
    };
    const unsubscribe = onAuthStateChanged(auth, open);
    return () => {
      disposed = true;
      unsubscribe();
    };
  }

  private getPushSubDocId(userId: string, endpoint: string): string {
    let hash = 0;
    for (let i = 0; i < endpoint.length; i++) {
      hash = (hash * 31 + endpoint.charCodeAt(i)) >>> 0;
    }
    return `${userId}_${hash.toString(36)}`.slice(0, 120);
  }

  async logout(pushEndpoint?: string) {
    const uid = this.currentUser?.id || auth.currentUser?.uid;
    if (uid && pushEndpoint) {
      try {
        const docId = this.getPushSubDocId(uid, pushEndpoint);
        await Promise.race([
          deleteDoc(doc(db, PUSH_SUBSCRIPTIONS, docId)),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch {
        // Non-fatal: proceed with signOut
      }
    }
    await signOut(auth);
    this.clearActiveCompanyPreference(uid);
    this.currentUser = null;
    localStorage.removeItem('last_known_user');
  }

  async getCurrentUserDoc(userId: string): Promise<User | null> {
    if (!auth.currentUser || auth.currentUser.uid !== userId) {
      return null;
    }
    try {
      let snap;
      try {
        snap = await getDocFromServer(doc(db, USERS, userId));
      } catch {
        snap = await getDoc(doc(db, USERS, userId));
      }
      if (!snap.exists()) return null;
      const privateData = await this.fetchOwnPrivateProfile(userId);
      const baseUser = mergePrivateIntoUser(
        userId,
        { email: auth.currentUser?.email || '', ...snap.data() },
        privateData
      );
      const preferredCompanyId = this.getActiveCompanyPreference(userId);
      const { user: scopedUser } = await this.applyCompanyScopedSessionContext(
        baseUser,
        preferredCompanyId || undefined
      );
      const resolved = await this.resolveAndCorrectCompanyName(scopedUser);
      this.currentUser = resolved;
      return resolved;
    } catch (err: any) {
      console.warn("Failed to get current user doc:", err);
      return null;
    }
  }

  /* 🕒 AUTO-CLOSE ENGINE */

  /**
   * Closes forgotten shifts at their planned end and flags them for review.
   * Clock-ins from today are never touched. See resolveAutoClose for the rules.
   */
  private async closeForgottenShifts(companyId: string, userId?: string): Promise<boolean> {
    const filters = [where('companyId', '==', companyId), where('checkOut', '==', null)];
    if (userId) filters.push(where('userId', '==', userId));
    const snap = await getDocs(query(collection(db, ATTENDANCE), ...filters));
    const now = new Date();
    const forgotten = snap.docs.flatMap((d) => {
      const checkIn = this.convertToDate(d.data().checkIn);
      return checkIn && toYmd(checkIn) !== toYmd(now)
        ? [{ ref: d.ref, userId: String(d.data().userId || ''), checkIn }]
        : [];
    });
    if (forgotten.length === 0) return false;

    const days = Array.from(
      new Set(forgotten.flatMap((r) => [-1, 0, 1].map((n) => addDays(toYmd(r.checkIn), n))))
    );
    const modern = hasWorkplaceFeatures(companyId);
    const [schedules, rota] = await Promise.all([this.getShiftSchedules(), modern ? this.getRotaForDays(days) : []]);

    const batch = writeBatch(db);
    let count = 0;
    for (const r of forgotten.slice(0, 400)) {
      const close = (modern ? resolveAutoClose : resolveAutoCloseOriginal)({ userId: r.userId, checkIn: r.checkIn, now, schedules, rota });
      if (!close) continue;
      batch.update(r.ref, {
        checkOut: Timestamp.fromDate(close.checkOut),
        duration: close.durationMinutes,
        autoClosed: true,
        needsReview: true,
      });
      count++;
    }
    if (count === 0) return false;
    await batch.commit();
    return true;
  }

  async processAllAutoClosures(): Promise<boolean> {
    try {
      this.ensureAdmin();
      const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
      return companyId ? await this.closeForgottenShifts(companyId) : false;
    } catch (err) {
      console.warn("Global auto-close warning (non-fatal):", err);
      return false;
    }
  }

  async processAutoClosures(userId: string): Promise<boolean> {
    try {
      const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
      return companyId ? await this.closeForgottenShifts(companyId, userId) : false;
    } catch (err) {
      console.warn("User auto-close warning (non-fatal):", err);
      return false;
    }
  }

  /* 📢 COMMUNICATIONS (Broadcasts) */
  async getActiveBroadcasts(): Promise<Broadcast[]> {
    try {
      this.ensureAuth();
      const user = this.currentUser!;
      const companyId = (user.companyId || '').trim().toUpperCase();
      if (!companyId) return [];
      const q = query(collection(db, BROADCASTS), where('companyId', '==', companyId), where('active', '==', true));
      const snap = await getDocs(q);
      const userProjects = await this.getProjects(user.id);
      const userProjectIds = userProjects.map(p => p.id);
      const items = snap.docs.map(d => {
        const data = d.data();
        return { 
          id: d.id, 
          ...data, 
          companyId: data.companyId || '',
          createdAt: this.convertToDate(data.createdAt) || new Date() 
        } as any as Broadcast;
      });
      return items.filter(b => {
        const hasProjectFilter = b.targetProjectIds && b.targetProjectIds.length > 0;
        const hasUserFilter = b.targetUserIds && b.targetUserIds.length > 0;
        if (!hasProjectFilter && !hasUserFilter) return true;
        const userMatch = hasUserFilter && b.targetUserIds!.includes(user.id);
        const projectMatch = hasProjectFilter && b.targetProjectIds!.some(pid => userProjectIds.includes(pid));
        return userMatch || projectMatch;
      }).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    } catch (err) {
      console.error("Broadcasts fetch error:", err);
      return [];
    }
  }

  async getAllBroadcasts(): Promise<Broadcast[]> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    const q = query(collection(db, BROADCASTS), where('companyId', '==', companyId));
    const snap = await getDocs(q);
    const broadcasts = snap.docs.map(d => {
      const data = d.data();
      return { id: d.id, ...data, createdAt: this.convertToDate(data.createdAt) || new Date() } as any as Broadcast;
    });
    return broadcasts.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async saveBroadcast(broadcast: Partial<Broadcast>) {
    this.ensureAdmin();
    const dataToSave = {
      ...broadcast,
      companyId: this.currentUser?.companyId || '',
      targetProjectIds: broadcast.targetProjectIds || [],
      targetUserIds: broadcast.targetUserIds || []
    };
    if (broadcast.id) {
      const { id, ...data } = dataToSave;
      await updateDoc(doc(db, BROADCASTS, id), this.sanitize({ ...data, updatedAt: serverTimestamp() }));
    } else {
      await addDoc(collection(db, BROADCASTS), this.sanitize({ ...dataToSave, createdAt: serverTimestamp(), active: broadcast.active ?? true }));
    }
  }

  async deleteBroadcast(id: string) {
    this.ensureAdmin();
    await deleteDoc(doc(db, BROADCASTS, id));
  }

  /* ⚙️ GLOBAL SETTINGS & HOLIDAYS */
  async getGlobalSettings(): Promise<{ standardHours: number; reportFromDate?: string; reportToDate?: string }> {
    try {
      const companyId = this.currentUser?.companyId || 'ABSAR';
      const snap = await getDoc(doc(db, SETTINGS, `config_${companyId}`));
      if (snap.exists()) {
        const data = snap.data();
        return {
          standardHours: Number(data.standardHours) || 240,
          reportFromDate: data.reportFromDate || '',
          reportToDate: data.reportToDate || ''
        };
      }
    } catch (e) {}
    return { standardHours: 240, reportFromDate: '', reportToDate: '' };
  }

  async saveGlobalSettings(settings: { standardHours?: number; reportFromDate?: string; reportToDate?: string }) {
    this.ensureAdmin();
    const companyId = this.currentUser?.companyId || 'ABSAR';
    const updateData: any = {};
    if (settings.standardHours !== undefined) {
      updateData.standardHours = Number(settings.standardHours);
    }
    if (settings.reportFromDate !== undefined) {
      updateData.reportFromDate = settings.reportFromDate;
    }
    if (settings.reportToDate !== undefined) {
      updateData.reportToDate = settings.reportToDate;
    }
    updateData.companyId = companyId;
    updateData.updatedAt = serverTimestamp();
    updateData.updatedBy = this.currentUser?.id;

    await setDoc(doc(db, SETTINGS, `config_${companyId}`), this.sanitize(updateData), { merge: true });
  }

  async getHolidays(): Promise<Holiday[]> {
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    const snap = await getDocs(query(collection(db, HOLIDAYS), where('companyId', '==', companyId)));
    return snap.docs.map(d => ({ id: d.id, ...(d.data() as any) } as Holiday));
  }

  async saveHoliday(holiday: Partial<Holiday>) {
    this.ensureAdmin();
    const data = { ...holiday, companyId: this.currentUser?.companyId || '' };
    if (holiday.id) await updateDoc(doc(db, HOLIDAYS, holiday.id), this.sanitize(data));
    else await addDoc(collection(db, HOLIDAYS), this.sanitize(data));
  }

  async deleteHoliday(id: string) {
    this.ensureAdmin();
    await deleteDoc(doc(db, HOLIDAYS, id));
  }

  /* ⏱️ ATTENDANCE ACTIONS */
  async checkIn(user: User, location?: { lat: number, lng: number, accuracy?: number }, projectId?: string) {
    this.ensureAuth();
    const docData = {
      userId: user.id,
      userName: user.name || user.email || 'Unknown User',
      companyId: user.companyId || this.currentUser?.companyId || 'ABSAR',
      checkIn: serverTimestamp(),
      checkOut: null,
      ...(hasWorkplaceFeatures(user.companyId || this.currentUser?.companyId || 'ABSAR') ? { day: toYmd(new Date()) } : {}),
      projectId: projectId || null,
      location: location || null,
      needsReview: false
    };
    await addDoc(collection(db, ATTENDANCE), this.sanitize(docData));
  }

  async checkOut(recordId: string, location?: { lat: number, lng: number, accuracy?: number }, outsideGeofence: boolean = false) {
    this.ensureAuth();
    const snap = await getDoc(doc(db, ATTENDANCE, recordId));
    if (!snap.exists()) return;
    const data = snap.data();
    const checkIn = this.convertToDate(data.checkIn) || new Date();
    const checkOut = new Date();
    const duration = (checkOut.getTime() - checkIn.getTime()) / 60000;
    await updateDoc(doc(db, ATTENDANCE, recordId), this.sanitize({
      checkOut: serverTimestamp(),
      checkOutLocation: location || null,
      duration: duration > 0 ? duration : 0,
      needsReview: outsideGeofence,
      autoClosed: false // Explicitly clear if it was set by background agent
    }));
  }

  private convertToDate(val: any): Date | undefined {
    if (!val) return undefined;
    if (val instanceof Timestamp) return val.toDate();
    if (val instanceof Date) return val;
    if (typeof val.toDate === 'function') return val.toDate();
    if (typeof val.seconds === 'number') return new Date(val.seconds * 1000);
    return undefined;
  }

  async getAttendanceHistory(userId: string): Promise<AttendanceRecord[]> {
    this.ensureAuth();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    const q = query(
      collection(db, ATTENDANCE),
      where('companyId', '==', companyId),
      where('userId', '==', userId)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => {
      const r = d.data();
      const checkIn = this.convertToDate(r.checkIn);
      const checkOut = this.convertToDate(r.checkOut);
      let duration = Number(r.duration);
      if ((!duration || isNaN(duration)) && checkIn && checkOut) {
        duration = (checkOut.getTime() - checkIn.getTime()) / 60000;
      }
      return { id: d.id, ...r, checkIn, checkOut, duration } as AttendanceRecord;
    }).filter(r => r.checkIn !== undefined)
      .sort((a, b) => (b.checkIn?.getTime() || 0) - (a.checkIn?.getTime() || 0)) as AttendanceRecord[];
  }

  /* 🏗️ PROJECT ACTIONS */
  private mapProjectDoc(id: string, data: any): Project {
    const empWfId = typeof data.employeeWorkflowId === 'string' ? data.employeeWorkflowId.trim() : '';
    const matWfId = typeof data.materialWorkflowId === 'string' ? data.materialWorkflowId.trim() : '';
    return {
      id,
      companyId: data.companyId || '',
      name: data.name || '',
      geofence: data.geofence || { lat: 0, lng: 0, radius: 100, enabled: true },
      assignedUserIds: Array.isArray(data.assignedUserIds) ? data.assignedUserIds : [],
      ...(empWfId ? { employeeWorkflowId: empWfId } : {}),
      ...(matWfId ? { materialWorkflowId: matWfId } : {}),
    };
  }

  async getProjects(userId?: string): Promise<Project[]> {
    this.ensureAuth();
    try {
      const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
      if (!companyId) return [];
      const q = query(collection(db, PROJECTS), where('companyId', '==', companyId));
      const snap = await getDocs(q);
      const projects = snap.docs
        .map((d) => this.mapProjectDoc(d.id, d.data()))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (userId) {
        return projects.filter((p) => p.assignedUserIds.includes(userId));
      }
      return projects;
    } catch (err) {
      console.error("Projects fetch error:", err);
      return [];
    }
  }

  async saveProject(project: Partial<Project>): Promise<string> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    const cleanName = (project.name || '').trim();
    if (!cleanName || cleanName.length > 150) {
      throw new Error('Project name must be between 1 and 150 characters.');
    }

    const assignedUserIds = Array.from(
      new Set(
        (Array.isArray(project.assignedUserIds) ? project.assignedUserIds : [])
          .map((uid) => String(uid || '').trim())
          .filter(Boolean)
      )
    );

    const employeeWorkflowId = (project.employeeWorkflowId || '').trim();
    const materialWorkflowId = (project.materialWorkflowId || '').trim();

    if (employeeWorkflowId) {
      const wfSnap = await getDoc(doc(db, APPROVAL_WORKFLOWS, employeeWorkflowId));
      if (!wfSnap.exists()) {
        throw new Error('Selected employee request workflow was not found.');
      }
      const wf = this.mapWorkflowDoc(wfSnap.id, wfSnap.data());
      if ((wf.companyId || '').trim().toUpperCase() !== companyId) {
        throw new Error('Selected employee workflow belongs to a different company.');
      }
      if (wf.requestCategory !== 'employee' && wf.requestCategory !== 'both') {
        throw new Error('Selected employee workflow does not support Employee Requests.');
      }
    }

    if (materialWorkflowId) {
      const wfSnap = await getDoc(doc(db, APPROVAL_WORKFLOWS, materialWorkflowId));
      if (!wfSnap.exists()) {
        throw new Error('Selected material request workflow was not found.');
      }
      const wf = this.mapWorkflowDoc(wfSnap.id, wfSnap.data());
      if ((wf.companyId || '').trim().toUpperCase() !== companyId) {
        throw new Error('Selected material workflow belongs to a different company.');
      }
      if (wf.requestCategory !== 'material' && wf.requestCategory !== 'both') {
        throw new Error('Selected material workflow does not support Material Requests.');
      }
    }

    const payload = this.sanitize({
      companyId,
      name: cleanName,
      geofence: project.geofence || { lat: 0, lng: 0, radius: 100, enabled: true },
      assignedUserIds,
      employeeWorkflowId,
      materialWorkflowId,
    });

    try {
      if (project.id) {
        await updateDoc(doc(db, PROJECTS, project.id), payload);
        return project.id;
      }
      const ref = await addDoc(collection(db, PROJECTS), payload);
      return ref.id;
    } catch (error) {
      this.handleFirestoreError(
        error,
        project.id ? OperationType.UPDATE : OperationType.CREATE,
        project.id ? `${PROJECTS}/${project.id}` : PROJECTS
      );
    }
  }

  async syncUserProjects(userId: string, selectedProjectIds: string[]): Promise<void> {
    this.ensureAdmin();
    const uid = (userId || '').trim();
    if (!uid) return;
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return;

    const targetSet = new Set(selectedProjectIds.map((id) => id.trim()).filter(Boolean));
    try {
      const snap = await getDocs(query(collection(db, PROJECTS), where('companyId', '==', companyId)));
      const batch = writeBatch(db);
      let changes = 0;

      snap.docs.forEach((d) => {
        const current = Array.isArray(d.data()?.assignedUserIds)
          ? (d.data().assignedUserIds as string[])
          : [];
        const hasUser = current.includes(uid);
        const shouldHave = targetSet.has(d.id);

        if (shouldHave && !hasUser) {
          batch.update(d.ref, { assignedUserIds: [...current, uid] });
          changes++;
        } else if (!shouldHave && hasUser) {
          batch.update(d.ref, { assignedUserIds: current.filter((x) => x !== uid) });
          changes++;
        }
      });

      if (changes > 0) {
        await batch.commit();
      }
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, PROJECTS);
    }
  }

  async syncUserShift(userId: string, selectedShiftId: string | null): Promise<void> {
    this.ensureAdmin();
    const uid = (userId || '').trim();
    if (!uid) return;
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return;

    const targetId = selectedShiftId ? selectedShiftId.trim() : null;
    try {
      const snap = await getDocs(query(collection(db, SHIFTS), where('companyId', '==', companyId)));
      const batch = writeBatch(db);
      let changes = 0;

      snap.docs.forEach((d) => {
        const current = Array.isArray(d.data()?.assignedUserIds)
          ? (d.data().assignedUserIds as string[])
          : [];
        const hasUser = current.includes(uid);
        const shouldHave = Boolean(targetId && d.id === targetId);

        if (shouldHave && !hasUser) {
          batch.update(d.ref, { assignedUserIds: [...current, uid] });
          changes++;
        } else if (!shouldHave && hasUser) {
          batch.update(d.ref, { assignedUserIds: current.filter((x) => x !== uid) });
          changes++;
        }
      });

      if (changes > 0) {
        await batch.commit();
      }
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, SHIFTS);
    }
  }

  async assignWorkflowToProjects(
    workflowId: string,
    category: WorkflowCategory,
    selectedProjectIds: string[]
  ): Promise<void> {
    this.ensureAdmin();
    const wfId = (workflowId || '').trim();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!wfId || !companyId) return;

    const selectedSet = new Set(selectedProjectIds.map((id) => id.trim()).filter(Boolean));
    const supportsEmp = category === 'employee' || category === 'both';
    const supportsMat = category === 'material' || category === 'both';

    try {
      const snap = await getDocs(query(collection(db, PROJECTS), where('companyId', '==', companyId)));
      const batch = writeBatch(db);
      let changes = 0;

      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const isSelected = selectedSet.has(d.id);
        const currentEmp = typeof data.employeeWorkflowId === 'string' ? data.employeeWorkflowId.trim() : '';
        const currentMat = typeof data.materialWorkflowId === 'string' ? data.materialWorkflowId.trim() : '';
        const patch: Record<string, string> = {};

        if (supportsEmp) {
          if (isSelected && currentEmp !== wfId) {
            patch.employeeWorkflowId = wfId;
          } else if (!isSelected && currentEmp === wfId) {
            patch.employeeWorkflowId = '';
          }
        } else if (currentEmp === wfId) {
          patch.employeeWorkflowId = '';
        }

        if (supportsMat) {
          if (isSelected && currentMat !== wfId) {
            patch.materialWorkflowId = wfId;
          } else if (!isSelected && currentMat === wfId) {
            patch.materialWorkflowId = '';
          }
        } else if (currentMat === wfId) {
          patch.materialWorkflowId = '';
        }

        if (Object.keys(patch).length > 0) {
          batch.update(d.ref, patch);
          changes++;
        }
      });

      if (changes > 0) {
        await batch.commit();
      }
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, PROJECTS);
    }
  }

  async deleteProject(id: string) {
    this.ensureAdmin();
    await deleteDoc(doc(db, PROJECTS, id));
  }

  /* 👥 ADMIN TOOLS */
  async getUsers(): Promise<User[]> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    const [usersSnap, privateSnap] = await Promise.all([
      getDocs(query(collection(db, USERS), where('companyId', '==', companyId))),
      getDocs(query(collection(db, EMPLOYEE_PRIVATE), where('companyId', '==', companyId))).catch((err) => {
        console.warn('[Non-fatal] Failed to load employee_private records:', err);
        return null;
      }),
    ]);
    const privateByUid = new Map<string, Record<string, any>>();
    if (privateSnap) {
      for (const d of privateSnap.docs) {
        privateByUid.set(d.id, d.data() as Record<string, any>);
      }
    }
    return usersSnap.docs.map((d) =>
      mergePrivateIntoUser(d.id, d.data() as Record<string, any>, privateByUid.get(d.id))
    );
  }

  async getAllAttendance(): Promise<AttendanceRecord[]> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    const snap = await getDocs(query(collection(db, ATTENDANCE), where('companyId', '==', companyId)));
    return snap.docs.map(d => {
      const r = d.data();
      const cin = this.convertToDate(r.checkIn);
      const cout = this.convertToDate(r.checkOut);
      let duration = Number(r.duration);
      if ((!duration || isNaN(duration)) && cin && cout) {
        duration = (cout.getTime() - cin.getTime()) / 60000;
      }
      return { id: d.id, ...r, checkIn: cin, checkOut: cout, duration } as AttendanceRecord;
    });
  }

  private mapAttendance(d: { id: string; data: () => any }): AttendanceRecord {
    const r = d.data();
    const checkIn = this.convertToDate(r.checkIn);
    const checkOut = this.convertToDate(r.checkOut);
    let duration = Number(r.duration);
    if (!duration && checkIn && checkOut) duration = (checkOut.getTime() - checkIn.getTime()) / 60000;
    return { id: d.id, ...r, checkIn, checkOut, duration } as AttendanceRecord;
  }

  private attendanceQuery(field: 'checkOut' | 'day', value: string | null, userId?: string) {
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    const filters = [where('companyId', '==', companyId), where(field, '==', value)];
    if (userId) filters.push(where('userId', '==', userId));
    return query(collection(db, ATTENDANCE), ...filters);
  }

  /** Live list of people clocked in now. Reads only open shifts, never the full history. */
  subscribeToOpenAttendance(
    onChange: (records: AttendanceRecord[]) => void,
    onError: (err: any) => void
  ): Unsubscribe {
    this.ensureAuth();
    return onSnapshot(
      this.attendanceQuery('checkOut', null),
      (snap) => onChange(snap.docs.map((d) => this.mapAttendance(d)).filter((r) => r.checkIn)),
      onError
    );
  }

  /** Today's clock-ins plus shifts still open from last night. Pass user ids for one team only. */
  async getAttendanceForToday(userIds?: string[]): Promise<AttendanceRecord[]> {
    this.ensureAuth();
    const today = toYmd(new Date());
    const people: (string | undefined)[] = userIds ?? [undefined];
    const snaps = await Promise.all(
      people.flatMap((uid) => [
        getDocs(this.attendanceQuery('day', today, uid)),
        getDocs(this.attendanceQuery('checkOut', null, uid)),
      ])
    );
    const byId = new Map<string, AttendanceRecord>();
    for (const snap of snaps) for (const d of snap.docs) byId.set(d.id, this.mapAttendance(d));
    return Array.from(byId.values()).filter((r) => r.checkIn);
  }

  /** Published rota shifts for the given days. */
  async getRotaForDays(days: string[]): Promise<RotaShift[]> {
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId || days.length === 0) return [];
    try {
      const snaps = await Promise.all(
        days.map((day) =>
          getDocs(
            query(
              collection(db, ROTA_SHIFTS),
              where('companyId', '==', companyId),
              where('status', '==', 'published'),
              where('day', '==', day)
            )
          )
        )
      );
      return snaps.flatMap((snap) => snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as RotaShift)));
    } catch (err) {
      // The rota is optional: fixed weekly shifts still work without it
      console.warn('[Non-fatal] Rota could not be loaded:', err);
      return [];
    }
  }

  private toLocalDateString(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  async getMonthlyReports(from?: Date, to?: Date, holidays: Holiday[] = []): Promise<MonthlyReport[]> {
    this.ensureAdmin();
    const [allLogs, users, policy] = await Promise.all([
      this.getAllAttendance(),
      this.getUsers(),
      this.getCompanyPayrollPolicy(),
    ]);
    return this.computeMonthlyReports(allLogs, users, holidays, from, to, policy);
  }

  computeMonthlyReports(
    allLogs: AttendanceRecord[],
    users: User[],
    holidays: Holiday[] = [],
    from?: Date,
    to?: Date,
    policyOverride?: PayrollPolicy
  ): MonthlyReport[] {
    const policy =
      policyOverride ||
      getFallbackPayrollPolicyForCompany(this.currentUser?.companyId || '');
    const grouped: Record<string, MonthlyReport> = {};
    const periodBoundsMap: Record<string, PayrollPeriodBounds> = {};
    const userWorkDays: Record<string, Set<string>> = {};

    const start = from ? new Date(from) : null;
    if (start) start.setHours(0, 0, 0, 0);
    const end = to ? new Date(to) : null;
    if (end) end.setHours(23, 59, 59, 999);

    allLogs.forEach(r => {
      const cin = r.checkIn;
      const cout = r.checkOut;
      if (!cin) return;

      const compareDate = new Date(cin);
      compareDate.setHours(0, 0, 0, 0);

      if (start && compareDate < start) return;
      if (end && compareDate > end) return;

      const bounds = getPayrollPeriodForDate(cin, policy);
      const key = bounds.periodKey;
      periodBoundsMap[key] = bounds;
      grouped[key] ??= { month: bounds.monthName, year: bounds.year, employees: [] };

      const user = users.find(u => u.id === r.userId);
      if (!user) return;

      const userKey = `${key}-${user.id}`;
      userWorkDays[userKey] ??= new Set();
      userWorkDays[userKey].add(this.toLocalDateString(cin));

      const pId = r.projectId || 'none';
      let emp = grouped[key].employees.find(e => e.userId === user.id && e.projectId === pId);
      if (!emp) {
        emp = { userId: user.id, name: user.name, totalHours: 0, shiftCount: 0, projectId: pId, flaggedCount: 0, absentDays: 0, daysWorked: 0 };
        grouped[key].employees.push(emp);
      }

      emp.shiftCount++;
      const rawDuration = Number(r.duration);
      const calcDuration = cout ? (cout.getTime() - cin.getTime()) / 3600000 : 0;
      const finalDuration = (!isNaN(rawDuration) && rawDuration > 0) ? (rawDuration / 60) : calcDuration;

      emp.totalHours += finalDuration;
      if (r.needsReview) emp.flaggedCount++;
    });

    if (start && end) {
      const curr = new Date(start);
      while (curr <= end) {
        const bounds = getPayrollPeriodForDate(curr, policy);
        const key = bounds.periodKey;
        if (!grouped[key]) {
          periodBoundsMap[key] = bounds;
          grouped[key] = { month: bounds.monthName, year: bounds.year, employees: [] };
        }
        curr.setMonth(curr.getMonth() + 1);
      }
    }

    const dayAlias: Record<string, string> = {
      sun: 'sunday', mon: 'monday', tue: 'tuesday', wed: 'wednesday',
      thu: 'thursday', fri: 'friday', sat: 'saturday',
    };
    const workingDaysSet = new Set(
      (policy.defaultWorkingDays || []).map(d => {
        const clean = String(d).trim().toLowerCase();
        return dayAlias[clean] || clean;
      })
    );
    const weekdayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

    Object.entries(grouped).forEach(([key, report]) => {
      const bounds = periodBoundsMap[key];
      const cycleStart = bounds ? new Date(`${bounds.startDate}T00:00:00`) : new Date(report.year, 0, 1);
      const cycleEnd = bounds ? new Date(`${bounds.endDate}T23:59:59`) : new Date(report.year, 11, 31);
      const actualStart = start && start > cycleStart ? start : cycleStart;
      const actualEnd = end && end < cycleEnd ? end : cycleEnd;

      users.forEach(user => {
        let emp = report.employees.find(e => e.userId === user.id);
        if (!emp) {
          emp = { userId: user.id, name: user.name, totalHours: 0, shiftCount: 0, projectId: 'none', flaggedCount: 0, absentDays: 0, expectedDays: 0, daysWorked: 0 };
          report.employees.push(emp);
        }

        const userKey = `${key}-${user.id}`;
        const workedDays = userWorkDays[userKey] || new Set();
        const current = new Date(actualStart);

        let expectedDaysCount = 0;
        const actualDaysWorkedCount = workedDays.size;

        while (current <= actualEnd) {
          const dateStr = this.toLocalDateString(current);
          const dayName = weekdayNames[current.getDay()];
          const isRestDay = workingDaysSet.size > 0 && !workingDaysSet.has(dayName);
          const isHoliday = holidays.some(h => h.date === dateStr);

          if (!isRestDay && !isHoliday) {
            expectedDaysCount++;
          }
          current.setDate(current.getDate() + 1);
        }

        // Never fabricate a 30-day absence when company policy is not yet configured
        const absentCount = policy.isConfigured
          ? Math.max(0, expectedDaysCount - actualDaysWorkedCount)
          : 0;

        const userEntries = report.employees.filter(e => e.userId === user.id);
        userEntries.forEach((e, idx) => {
          e.absentDays = (idx === 0) ? absentCount : 0;
          e.expectedDays = (idx === 0) ? expectedDaysCount : 0;
          e.daysWorked = (idx === 0) ? actualDaysWorkedCount : 0;
        });
      });
    });

    return Object.values(grouped).sort((a,b) => (a.year * 12 + new Date(`${a.month} 1`).getMonth()) - (b.year * 12 + new Date(`${b.month} 1`).getMonth()));
  }

  async getCompanyStaffDirectory(options?: { adminsOnly?: boolean }): Promise<User[]> {
    this.ensureAuth();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    try {
      const q = options?.adminsOnly
        ? query(collection(db, USERS), where('companyId', '==', companyId), where('role', '==', 'admin'))
        : query(collection(db, USERS), where('companyId', '==', companyId));
      const snap = await getDocs(q);
      return snap.docs
        .map(d => ({ id: d.id, ...(d.data() as any) } as User))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    } catch (error) {
      this.handleFirestoreError(error, OperationType.LIST, USERS);
    }
  }

  async saveUser(user: Partial<User>) {
    this.ensureAdmin();
    if (!user.id) throw new Error('User ID is required.');
    const resolvedActivationStatus =
      user.activationStatus || (user.disabled ? 'suspended' : 'active');
    const cleanManagerId = typeof user.managerId === 'string' ? user.managerId.trim() : '';
    const cleanManagerName = typeof user.managerName === 'string' ? user.managerName.trim() : '';
    const resolvedCompanyId = String(user.companyId || this.currentUser?.companyId || 'ABSAR').trim().toUpperCase();
    const resolvedCompanyName = user.company || this.currentUser?.company || 'Absar Alomran Co.';

    const { publicData, privateData } = splitUserFields(user as Record<string, any>);
    delete publicData.id;

    const publicPayload: Record<string, any> = {
      ...publicData,
      activationStatus: resolvedActivationStatus,
      workflowRoles: Array.isArray(user.workflowRoles) ? Array.from(new Set(user.workflowRoles)) : [],
      companyId: resolvedCompanyId,
      company: resolvedCompanyName,
      managerId: cleanManagerId ? cleanManagerId : deleteField(),
      managerName: cleanManagerId && cleanManagerName ? cleanManagerName : deleteField(),
    };

    const userRef = doc(db, USERS, user.id);
    const privRef = doc(db, EMPLOYEE_PRIVATE, user.id);
    const allowCompanyMigration =
      typeof user.companyId === 'string' &&
      user.companyId.trim().length > 0 &&
      user.companyId.trim().toUpperCase() !== (this.currentUser?.companyId || '').trim().toUpperCase();

    const existingUserPreSnap = await getDoc(userRef);
    const existingUserPreData = existingUserPreSnap.exists()
      ? (existingUserPreSnap.data() as Record<string, any>)
      : null;
    const isInternalCompany =
      resolvedCompanyId === INTERNAL_ABSAR_COMPANY_ID ||
      isInternalCompanySub(resolvedCompanyId, await this.getCompanySubscription(resolvedCompanyId));

    const preWasActive = Boolean(
      existingUserPreData &&
        existingUserPreData.disabled !== true &&
        existingUserPreData.activationStatus !== 'pending' &&
        existingUserPreData.activationStatus !== 'suspended'
    );
    const preWillBeActive = Boolean(
      user.disabled !== true &&
        resolvedActivationStatus !== 'pending' &&
        resolvedActivationStatus !== 'suspended'
    );

    // Commercial companies MUST execute inactive->active transitions via atomic server seat transaction
    // before updating profile/private fields (Firestore rules block direct client activation).
    if (!isInternalCompany && existingUserPreData && preWasActive !== preWillBeActive) {
      await saasApi.adminSetUserStatus({
        companyId: resolvedCompanyId,
        userId: user.id,
        disabled: Boolean(user.disabled),
        activationStatus: resolvedActivationStatus,
      });
    }

    // Atomically read both docs, merge preserved + legacy + incoming private fields,
    // write employee_private/{id} first, and delete legacy fields from users/{id} ONLY
    // when their values are verified present in the private payload inside this transaction.
    let verifiedPrivateFields: Record<string, any> = {};
    await runTransaction(db, async (tx) => {
      const [existingUserSnap, existingPrivSnap] = await Promise.all([
        tx.get(userRef),
        tx.get(privRef),
      ]);
      const existingUserData = existingUserSnap.exists()
        ? (existingUserSnap.data() as Record<string, any>)
        : null;
      const existingPrivateData = existingPrivSnap.exists()
        ? (existingPrivSnap.data() as Record<string, any>)
        : null;

      const plan = buildTransactionalUserSavePlan({
        userId: user.id!,
        targetCompanyId: resolvedCompanyId,
        incomingUser: user,
        existingUserData,
        existingPrivateData,
        allowCompanyMigration,
      });

      verifiedPrivateFields = plan.nextPrivateFields;

      const txPrivatePayload: Record<string, any> = {
        ...plan.nextPrivateFields,
        userId: user.id,
        companyId: resolvedCompanyId,
        updatedAt: serverTimestamp(),
      };
      tx.set(privRef, this.sanitize(txPrivatePayload), { merge: true });

      const txPublicPayload: Record<string, any> = { ...publicPayload };
      for (const field of plan.legacyFieldsToDelete) {
        txPublicPayload[field] = deleteField();
      }
      if (existingUserSnap.exists()) {
        tx.set(userRef, this.sanitize(txPublicPayload), { merge: true });
      } else {
        tx.set(userRef, this.sanitize(txPublicPayload));
      }
    });

    // Update current in-memory session user with verified merged values if they edited themselves
    if (this.currentUser && user.id === this.currentUser.id) {
      this.currentUser = mergePrivateIntoUser(
        user.id,
        {
          ...this.currentUser,
          ...publicData,
          activationStatus: resolvedActivationStatus,
          workflowRoles: publicPayload.workflowRoles,
          companyId: resolvedCompanyId,
          company: resolvedCompanyName,
          managerId: cleanManagerId || undefined,
          managerName: cleanManagerId ? cleanManagerName || undefined : undefined,
        },
        verifiedPrivateFields
      );
      localStorage.setItem('last_known_user', JSON.stringify(this.currentUser));
    }

    await this.syncOpenRequestsViewerUids(resolvedCompanyId);
  }

  async getCompanySubscription(companyId: string): Promise<SubscriptionRecord | null> {
    const cid = (companyId || '').trim().toUpperCase();
    if (!cid) return null;
    try {
      const snap = await getDoc(doc(db, 'subscriptions', cid));
      return snap.exists() ? (snap.data() as SubscriptionRecord) : null;
    } catch {
      return null;
    }
  }

  async ensureActiveSeatAvailable(companyId: string, delta = 1, skipForDisabled = false): Promise<void> {
    if (skipForDisabled || delta <= 0) return;
    const cid = (companyId || '').trim().toUpperCase();
    if (!cid || cid === INTERNAL_ABSAR_COMPANY_ID) return;

    // 1. Authoritative server-side seat check when backend API is reachable
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (idToken) {
        const resp = await fetch('/api/billing/check-seat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-Auth': idToken,
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ companyId: cid, delta }),
        });
        if (resp.ok) {
          const check = await resp.json();
          if (check && check.allowed === false) {
            throw new Error(seatLimitErrorMessage(check.planId, Number(check.maxActiveUsers || 0)));
          }
          if (check && check.allowed === true) return;
        }
      }
    } catch (err: any) {
      if (typeof err?.message === 'string' && err.message.includes('maximum number of active users')) {
        throw err;
      }
      // Fall back to Firestore client verification if API unavailable
    }

    // 2. Fallback Firestore check against subscriptions/{companyId}
    const sub = await this.getCompanySubscription(cid);
    if (!sub || sub.isInternal || sub.status === 'internal') return;

    const usersSnap = await getDocs(query(collection(db, USERS), where('companyId', '==', cid)));
    let activeCount = 0;
    usersSnap.docs.forEach((d) => {
      const u = d.data() || {};
      if (u.disabled !== true && u.activationStatus !== 'pending' && u.activationStatus !== 'suspended' && !isTablet(u)) {
        activeCount++;
      }
    });
    const check = isSeatWithinLimit({
      currentActiveCount: activeCount,
      delta,
      maxActiveUsers: Number(sub.maxActiveUsers || INTERNAL_UNLIMITED_SEATS),
      isInternal: sub.isInternal,
    });
    if (!check.allowed) {
      throw new Error(seatLimitErrorMessage(sub.planId, Number(sub.maxActiveUsers || 0)));
    }
  }

  async activateUser(userId: string): Promise<void> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    const targetSnap = await getDoc(doc(db, USERS, userId));
    const targetData = targetSnap.exists() ? targetSnap.data() : null;
    const targetCompanyId = String(targetData?.companyId || companyId).trim().toUpperCase();
    const alreadyActive = Boolean(
      targetData &&
        targetData.disabled !== true &&
        targetData.activationStatus !== 'pending' &&
        targetData.activationStatus !== 'suspended'
    );
    const isInternalCompany =
      targetCompanyId === INTERNAL_ABSAR_COMPANY_ID ||
      isInternalCompanySub(targetCompanyId, await this.getCompanySubscription(targetCompanyId));

    if (!isInternalCompany) {
      await saasApi.adminActivateUser({ companyId: targetCompanyId, userId });
    } else {
      await setDoc(
        doc(db, USERS, userId),
        {
          disabled: false,
          activationStatus: 'active',
        },
        { merge: true }
      );
    }
    if (this.currentUser && userId === this.currentUser.id) {
      this.currentUser = {
        ...this.currentUser,
        disabled: false,
        activationStatus: 'active',
      };
    }
    if (companyId) {
      await this.syncOpenRequestsViewerUids(companyId);
    }
  }

  async updateOwnProfile(userId: string, updates: Partial<User>) {
    const current = auth.currentUser;
    if (!current || current.uid !== userId) {
      throw new Error("Unauthorized to update this profile.");
    }

    const publicUpdates: Record<string, any> = {};
    if (updates.name !== undefined) publicUpdates.name = updates.name;
    if (updates.department !== undefined) publicUpdates.department = updates.department;
    if (updates.avatar !== undefined) publicUpdates.avatar = updates.avatar;

    const privateUpdates: Record<string, any> = {};
    if (updates.ibanNumber !== undefined) privateUpdates.ibanNumber = updates.ibanNumber.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (updates.iqamaNumber !== undefined) privateUpdates.iqamaNumber = updates.iqamaNumber.replace(/\D/g, '');
    if (updates.bankCode !== undefined) privateUpdates.bankCode = updates.bankCode;

    if (Object.keys(publicUpdates).length > 0) {
      await updateDoc(doc(db, USERS, userId), this.sanitize(publicUpdates));
    }

    if (Object.keys(privateUpdates).length > 0) {
      const privRef = doc(db, EMPLOYEE_PRIVATE, userId);
      const existingSnap = await getDoc(privRef);
      if (existingSnap.exists()) {
        await updateDoc(
          privRef,
          this.sanitize({
            ...privateUpdates,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
        if (!companyId) {
          throw new Error('Company assignment is required to save banking details.');
        }
        await setDoc(
          privRef,
          this.sanitize({
            userId,
            companyId,
            ...privateUpdates,
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    if (this.currentUser && this.currentUser.id === userId) {
      this.currentUser = {
        ...this.currentUser,
        ...publicUpdates,
        ...privateUpdates,
      };
      localStorage.setItem('last_known_user', JSON.stringify(this.currentUser));
    }
  }

  async updateCompanyDetails(
    currentCompanyId: string,
    newCompanyId: string,
    newCompanyName: string
  ): Promise<void> {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      throw new Error("Only Administrators can modify company settings.");
    }

    const oldCid = currentCompanyId.trim().toUpperCase();
    const newCid = newCompanyId.trim().toUpperCase();
    const cleanName = newCompanyName.trim();

    if (!newCid) throw new Error("Company ID cannot be empty.");
    if (!cleanName) throw new Error("Company Name cannot be empty.");

    // 1. Create or update the target company document safely without touching protected billing fields
    if (newCid === oldCid) {
      await updateDoc(doc(db, COMPANIES, newCid), {
        name: cleanName,
        companyName: cleanName,
        updatedAt: new Date()
      });
    } else {
      const targetSnap = await getDoc(doc(db, COMPANIES, newCid));
      if (targetSnap.exists()) {
        await updateDoc(doc(db, COMPANIES, newCid), {
          name: cleanName,
          companyName: cleanName,
          updatedAt: new Date()
        });
      } else {
        await setDoc(doc(db, COMPANIES, newCid), {
          id: newCid,
          name: cleanName,
          companyName: cleanName,
          ownerId: this.currentUser.id,
          employeeCount: 1,
          createdAt: new Date(),
          updatedAt: new Date()
        });
      }
    }

    // 2. If the company ID actually changed, migrate all data!
    if (newCid !== oldCid) {
      console.log(`[Migration] Starting company ID migration from ${oldCid} to ${newCid}`);
      
      const collectionsToMigrate = [
        USERS,
        EMPLOYEE_PRIVATE,
        ATTENDANCE,
        PROJECTS,
        SHIFTS,
        HOLIDAYS,
        BROADCASTS,
        SETTINGS, // config_OLD_ID -> config_NEW_ID
        PAYROLL_ADJUSTMENTS,
        APPROVAL_WORKFLOWS,
        EMPLOYEE_REQUESTS,
        MATERIAL_REQUESTS
      ];

      for (const collName of collectionsToMigrate) {
        try {
          if (collName === SETTINGS) {
            // Settings has a unique ID: config_OLD_ID
            const oldConfigDoc = doc(db, SETTINGS, `config_${oldCid}`);
            const oldConfigSnap = await getDoc(oldConfigDoc);
            if (oldConfigSnap.exists()) {
              const data = oldConfigSnap.data();
              await setDoc(doc(db, SETTINGS, `config_${newCid}`), {
                ...data,
                companyId: newCid
              });
              await deleteDoc(oldConfigDoc);
            }
            continue;
          }

          // Query documents with the old companyId
          const q = query(collection(db, collName), where('companyId', '==', oldCid));
          const snap = await getDocs(q);

          if (snap.empty) continue;

          // Process in batches
          let batch = writeBatch(db);
          let count = 0;

          for (const d of snap.docs) {
            const docRef = doc(db, collName, d.id);
            const updateObj: any = { companyId: newCid };
            if (collName === USERS) {
              updateObj.company = cleanName;
            }
            batch.update(docRef, updateObj);
            count++;

            if (count >= 400) {
              await batch.commit();
              batch = writeBatch(db);
              count = 0;
            }
          }

          if (count > 0) {
            await batch.commit();
          }
          console.log(`[Migration] Migrated ${snap.size} documents in ${collName}`);
        } catch (e) {
          console.error(`[Migration Warning] Failed to migrate some documents in ${collName}:`, e);
        }
      }

      // Delete the old company document
      try {
        await deleteDoc(doc(db, COMPANIES, oldCid));
        console.log(`[Migration] Deleted old company document ${oldCid}`);
      } catch (e) {
        console.warn(`[Migration Warning] Could not delete old company document ${oldCid}:`, e);
      }
    } else {
      // If the ID didn't change, just update the company name for all users in the company in Firestore
      try {
        const q = query(collection(db, USERS), where('companyId', '==', oldCid));
        const snap = await getDocs(q);
        let batch = writeBatch(db);
        let count = 0;
        for (const d of snap.docs) {
          batch.update(doc(db, USERS, d.id), { company: cleanName });
          count++;
          if (count >= 400) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
          }
        }
        if (count > 0) {
          await batch.commit();
        }
      } catch (e) {
        console.error("[Company Name Update] Failed to propagate company name to other users:", e);
      }
    }

    // 3. Update local user state
    if (this.currentUser) {
      this.currentUser.companyId = newCid;
      this.currentUser.company = cleanName;
    }
  }

  async linkAdditionalCompany(companyId: string): Promise<void> {
    this.ensureAdmin();
    const cid = companyId.trim().toUpperCase();
    if (!cid) throw new Error("Company ID cannot be empty.");

    const companySnap = await getDoc(doc(db, COMPANIES, cid));
    if (!companySnap.exists()) {
      throw new Error(`Company ID "${cid}" does not exist in the database.`);
    }

    if (!this.currentUser) throw new Error("No active user session found.");
    const isSuperAdmin = this.currentUser.email === 'kinan88m@gmail.com';
    if (!isSuperAdmin && companySnap.data()?.ownerId !== this.currentUser.id) {
      throw new Error(`You can only link companies that you own ("${cid}" belongs to another administrator).`);
    }

    const currentAllowed = this.currentUser.allowedCompanies || [];
    // Always include the current/original companyId
    const originalCompanyId = (this.currentUser.companyId || '').trim().toUpperCase();
    
    const uniqueAllowed = new Set([originalCompanyId, ...currentAllowed]);
    uniqueAllowed.add(cid);

    const updatedList = Array.from(uniqueAllowed);
    
    await updateDoc(doc(db, USERS, this.currentUser.id), {
      allowedCompanies: updatedList,
      lastLinkedCompanyId: cid
    });

    this.currentUser.allowedCompanies = updatedList;
  }

  async unlinkCompany(companyId: string): Promise<void> {
    this.ensureAdmin();
    const cid = companyId.trim().toUpperCase();
    if (!cid) throw new Error("Company ID cannot be empty.");

    if (!this.currentUser) throw new Error("No active user session found.");

    const originalCompanyId = (this.currentUser.companyId || '').trim().toUpperCase();
    if (cid === originalCompanyId) {
      throw new Error("You cannot unlink your primary active company context. Switch to another company first.");
    }

    const currentAllowed = this.currentUser.allowedCompanies || [];
    const updatedList = currentAllowed.filter(c => c !== cid);

    await updateDoc(doc(db, USERS, this.currentUser.id), {
      allowedCompanies: updatedList
    });

    this.currentUser.allowedCompanies = updatedList;
  }

  async switchActiveCompany(companyId: string): Promise<void> {
    this.ensureAuth();
    const rawCid = normalizeCompanyCode(companyId);
    if (!rawCid) throw new Error("Company ID cannot be empty.");

    if (!this.currentUser) throw new Error("No active user session found.");

    // Resolve company-specific role from the AUTHORITATIVE primary Firestore
    // profile, never from this.currentUser (which may already represent a
    // different company's scoped role). Otherwise admin A -> employee B ->
    // admin A can incorrectly keep the employee role for A.
    const uid = auth.currentUser!.uid;
    const primarySnap = await getDoc(doc(db, USERS, uid));
    if (!primarySnap.exists()) {
      throw new Error('Your account profile could not be verified. Please sign in again.');
    }
    const primaryProfile = mergePrivateIntoUser(
      uid,
      { email: auth.currentUser?.email || '', ...primarySnap.data() },
      await this.fetchOwnPrivateProfile(uid)
    );
    const { user: scopedUser, matched, authorizedCompanies } =
      await this.applyCompanyScopedSessionContext(primaryProfile, rawCid);

    if (!matched || !scopedUser.companyId) {
      throw new Error("You do not have access to switch to this Company ID.");
    }

    const cid = scopedUser.companyId;
    let targetCompanyName = cid === 'ABSAR'
      ? 'Absar Alomran Co.'
      : cid === '1'
        ? 'Corporate Group 1'
        : cid;

    try {
      const snap = await getDoc(doc(db, COMPANIES, cid));
      if (snap.exists()) {
        targetCompanyName = snap.data()?.name || snap.data()?.companyName || targetCompanyName;
      }
    } catch (e) {
      console.warn("Permission or read error fetching target company name, using fallback.", e);
    }

    // Switching companies is a SESSION preference, not a change to the user's
    // primary company in Firestore. Ownership and company-specific admin roles
    // are verified against company_memberships / companies by rules and server.
    // Mutating users/{uid}.companyId here made the original company appear
    // unowned and caused permission errors in other tabs and on refresh.
    this.setActiveCompanyPreference(this.currentUser.id, cid);
    this.currentUser = {
      ...scopedUser,
      company: targetCompanyName,
      allowedCompanies: authorizedCompanies,
    };
  }

  async changeOwnPassword(newPassword: string) {
    const current = auth.currentUser;
    if (!current) {
      throw new Error("No authenticated session found.");
    }
    await updatePassword(current, newPassword);
  }

  async deleteUser(id: string) {
    this.ensureAdmin();
    try {
      const userSnap = await getDoc(doc(db, USERS, id));
      if (userSnap.exists()) {
        const userCompanyId = String(userSnap.data()?.companyId || '').trim().toUpperCase();
        if (userCompanyId) {
          await this.incrementEmployeeCount(userCompanyId, -1);
        }
      }
    } catch (e) {
      console.warn("Failed to decrement employee count on deletion:", e);
    }
    await deleteDoc(doc(db, EMPLOYEE_PRIVATE, id)).catch(() => {});
    await deleteDoc(doc(db, USERS, id));
  }

  async getShiftSchedules(): Promise<ShiftSchedule[]> {
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];
    const snap = await getDocs(query(collection(db, SHIFTS), where('companyId', '==', companyId)));
    return snap.docs.map(d => ({ id: d.id, ...(d.data() as any) } as ShiftSchedule));
  }

  async saveShiftSchedule(shift: Partial<ShiftSchedule>) {
    this.ensureAdmin();
    const data = { ...shift, companyId: this.currentUser?.companyId || '' };
    if (shift.id) await updateDoc(doc(db, SHIFTS, shift.id), this.sanitize(data));
    else await addDoc(collection(db, SHIFTS), this.sanitize(data));
  }

  async deleteShiftSchedule(id: string) {
    this.ensureAdmin();
    await deleteDoc(doc(db, SHIFTS, id));
  }

  async updateAttendanceRecord(id: string, updates: { checkIn: Date, checkOut?: Date }) {
    this.ensureAdmin();
    const duration = updates.checkOut ? (updates.checkOut.getTime() - updates.checkIn.getTime()) / 60000 : 0;
    await updateDoc(doc(db, ATTENDANCE, id), this.sanitize({
      checkIn: Timestamp.fromDate(updates.checkIn),
      checkOut: updates.checkOut ? Timestamp.fromDate(updates.checkOut) : null,
      duration: duration > 0 ? duration : 0,
      needsReview: false,
      ...(hasWorkplaceFeatures(this.currentUser?.companyId) ? { day: toYmd(updates.checkIn), autoClosed: false } : {})
    }));
  }

  /* 💸 PAYROLL POLICIES, PERIODS, AUDIT LOGS & ADJUSTMENTS */
  async getCompanyPayrollPolicy(companyId?: string): Promise<PayrollPolicy> {
    this.ensureAuth();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid) return getFallbackPayrollPolicyForCompany('');
    try {
      const snap = await getDoc(doc(db, PAYROLL_POLICIES, cid));
      if (snap.exists()) {
        const data = snap.data() as PayrollPolicy;
        return {
          ...getFallbackPayrollPolicyForCompany(cid),
          ...data,
          companyId: cid,
          isLegacyDefault: false,
        };
      }
    } catch (e) {
      // Fall back cleanly without mutating production data
    }
    return getFallbackPayrollPolicyForCompany(cid);
  }

  async saveCompanyPayrollPolicy(
    policyInput: PayrollPolicy,
    changeNote?: string
  ): Promise<PayrollPolicy> {
    this.ensureAdmin();
    const cid = String(policyInput.companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid) throw new Error('Active company ID is required to save payroll policy.');
    const actorUid = this.currentUser?.id || '';
    const actorName = this.currentUser?.name || this.currentUser?.email || 'Admin';
    const nowIso = new Date().toISOString();

    const saved = await runTransaction(db, async (tx) => {
      const policyRef = doc(db, PAYROLL_POLICIES, cid);
      const existingSnap = await tx.get(policyRef);
      const prevData = existingSnap.exists() ? (existingSnap.data() as PayrollPolicy) : null;
      const nextVersion = prevData ? Number(prevData.version || 1) + 1 : 1;

      const nextPolicy: PayrollPolicy = {
        ...policyInput,
        companyId: cid,
        version: nextVersion,
        isConfigured: true,
        isLegacyDefault: false,
        updatedAt: nowIso,
        updatedByUid: actorUid,
        updatedByName: actorName,
      };

      const versionRef = doc(db, PAYROLL_POLICY_VERSIONS, `${cid}_v${nextVersion}`);
      const versionDoc: PayrollPolicyVersion = {
        id: `${cid}_v${nextVersion}`,
        companyId: cid,
        version: nextVersion,
        effectiveFrom: nextPolicy.effectiveFrom,
        policy: nextPolicy,
        changedByUid: actorUid,
        changedByName: actorName,
        changeNote: changeNote || '',
        createdAt: nowIso,
      };

      const auditRef = doc(collection(db, PAYROLL_AUDIT_LOGS));
      const auditDoc: PayrollAuditLog = {
        companyId: cid,
        action: 'policy_changed',
        actorUid,
        actorName,
        summary: `Payroll policy updated to v${nextVersion} (effective ${nextPolicy.effectiveFrom})`,
        details: {
          previousVersion: prevData?.version ?? null,
          newVersion: nextVersion,
          effectiveFrom: nextPolicy.effectiveFrom,
          cycleType: nextPolicy.cycleType,
          cutoffStartDay: nextPolicy.cutoffStartDay,
          timezone: nextPolicy.timezone,
          currency: nextPolicy.currency,
          changeNote: changeNote || '',
        },
        createdAt: nowIso,
      };

      tx.set(policyRef, this.sanitize(nextPolicy));
      tx.set(versionRef, this.sanitize(versionDoc));
      tx.set(auditRef, this.sanitize(auditDoc));
      return nextPolicy;
    });

    return saved;
  }

  async getPayrollPolicyVersions(companyId?: string): Promise<PayrollPolicyVersion[]> {
    this.ensureAdmin();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid) return [];
    const snap = await getDocs(
      query(collection(db, PAYROLL_POLICY_VERSIONS), where('companyId', '==', cid))
    );
    return snap.docs
      .map(d => ({ id: d.id, ...(d.data() as any) } as PayrollPolicyVersion))
      .sort((a, b) => (b.version || 0) - (a.version || 0));
  }

  async getPayrollAuditLogs(companyId?: string): Promise<PayrollAuditLog[]> {
    this.ensureAdmin();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid) return [];
    const snap = await getDocs(
      query(collection(db, PAYROLL_AUDIT_LOGS), where('companyId', '==', cid))
    );
    return snap.docs
      .map(d => ({ id: d.id, ...(d.data() as any) } as PayrollAuditLog))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  async getPayrollPeriodSnapshot(periodKey: string, companyId?: string): Promise<PayrollPeriodSnapshot | null> {
    this.ensureAdmin();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid || !periodKey) return null;
    const snap = await getDoc(doc(db, PAYROLL_PERIODS, `${cid}_${periodKey}`));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as any) } as PayrollPeriodSnapshot;
  }

  async finalizePayrollPeriod(
    periodKeyOrSnapshot:
      | string
      | (Pick<PayrollPeriodSnapshot, 'companyId' | 'periodKey'> & Record<string, any>),
    companyId?: string
  ): Promise<PayrollPeriodSnapshot> {
    this.ensureAdmin();
    const periodKey =
      typeof periodKeyOrSnapshot === 'string' ? periodKeyOrSnapshot : periodKeyOrSnapshot.periodKey;
    const rawCid =
      typeof periodKeyOrSnapshot === 'string'
        ? companyId || this.currentUser?.companyId
        : periodKeyOrSnapshot.companyId || companyId || this.currentUser?.companyId;
    const cid = String(rawCid || '').trim().toUpperCase();
    if (!cid || !periodKey) {
      throw new Error('Active company ID and periodKey are required to finalize payroll period.');
    }

    const idToken = await auth.currentUser?.getIdToken(true);
    if (!idToken) {
      throw new Error('Authentication required to finalize payroll period.');
    }

    const resp = await fetch('/api/payroll/periods/finalize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': idToken,
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ companyId: cid, periodKey }),
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok || !payload?.snapshot) {
      throw new Error(payload?.error || `Failed to finalize payroll period (${resp.status}).`);
    }
    return payload.snapshot as PayrollPeriodSnapshot;
  }

  async reopenPayrollPeriod(periodKey: string, reason: string, companyId?: string): Promise<void> {
    this.ensureAdmin();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid || !periodKey) throw new Error('Company ID and periodKey are required.');
    const trimmedReason = String(reason || '').trim();
    if (trimmedReason.length < 3) {
      throw new Error('A written reason (at least 3 characters) is required to reopen a finalized payroll period.');
    }

    const idToken = await auth.currentUser?.getIdToken(true);
    if (!idToken) {
      throw new Error('Authentication required to reopen payroll period.');
    }

    const resp = await fetch('/api/payroll/periods/reopen', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Auth': idToken,
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ companyId: cid, periodKey, reason: trimmedReason }),
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(payload?.error || `Failed to reopen payroll period (${resp.status}).`);
    }
  }

  async getApprovedLeaveRequestsForCompany(companyId?: string): Promise<ApprovedLeaveEntry[]> {
    this.ensureAdmin();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid) return [];
    const snap = await getDocs(
      query(
        collection(db, EMPLOYEE_REQUESTS),
        where('companyId', '==', cid),
        where('requestType', '==', 'leave'),
        where('status', '==', 'approved')
      )
    );
    return snap.docs
      .map(d => {
        const data = d.data() as any;
        if (!data.requesterId || !data.startDate || !data.endDate) return null;
        const leaveCat = String(data.leaveCategory || '').toLowerCase();
        const isUnpaid = leaveCat.includes('unpaid') || leaveCat.includes('بدون راتب');
        return {
          id: d.id,
          userId: data.requesterId,
          startDate: String(data.startDate).slice(0, 10),
          endDate: String(data.endDate).slice(0, 10),
          isPaid: !isUnpaid,
          leaveType: data.leaveCategory || 'leave',
        } as ApprovedLeaveEntry;
      })
      .filter((x): x is ApprovedLeaveEntry => Boolean(x));
  }

  /**
   * Loads payroll adjustments for a canonical periodKey (YYYY-MM).
   * Reads BOTH new safe-ID docs (`${companyId}_${periodKey}_${userId}`) and
   * legacy `${year}-${month}-${userId}` docs scoped strictly to `companyId`.
   * New docs take precedence over legacy docs when both exist for the same user.
   */
  async getPayrollAdjustmentsForPeriod(
    period: Pick<PayrollPeriodBounds, 'periodKey' | 'year' | 'monthName'>,
    companyId?: string
  ): Promise<Record<string, PayrollAdjustmentInput>> {
    this.ensureAdmin();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid) return {};
    const q = query(
      collection(db, PAYROLL_ADJUSTMENTS),
      where('companyId', '==', cid),
      where('year', '==', period.year),
      where('month', '==', period.monthName)
    );
    const snap = await getDocs(q);
    const adjustments: Record<string, PayrollAdjustmentInput> = {};
    const matchedByPeriodKey = new Set<string>();

    snap.docs.forEach(d => {
      const data = d.data() as any;
      if (!data.userId) return;
      const isCanonical = data.periodKey === period.periodKey;
      if (matchedByPeriodKey.has(data.userId) && !isCanonical) return;
      if (isCanonical) matchedByPeriodKey.add(data.userId);
      adjustments[data.userId] = {
        otherDeductions: Number(data.otherDeductions || 0),
        reimbursements: Number(data.reimbursements || 0),
        additionalEarnings: Number(data.additionalEarnings || 0),
        absentDays: Number(data.absentDays || 0),
        approvedOvertimeHours:
          data.approvedOvertimeHours === undefined || data.approvedOvertimeHours === null
            ? null
            : Number(data.approvedOvertimeHours),
        overtimeAdjustmentHours:
          data.overtimeAdjustmentHours === undefined || data.overtimeAdjustmentHours === null
            ? null
            : Number(data.overtimeAdjustmentHours),
        overtimeAdjustmentReason:
          typeof data.overtimeAdjustmentReason === 'string' ? data.overtimeAdjustmentReason : '',
        unpaidLeaveDays: Number(data.unpaidLeaveDays || 0),
        notes: data.notes || '',
      };
    });
    return adjustments;
  }

  async savePayrollAdjustmentForPeriod(
    period: Pick<PayrollPeriodBounds, 'periodKey' | 'year' | 'monthName'>,
    userId: string,
    input: PayrollAdjustmentInput,
    companyId?: string
  ): Promise<void> {
    this.ensureAdmin();
    const cid = String(companyId || this.currentUser?.companyId || '').trim().toUpperCase();
    if (!cid) throw new Error('Active company ID is required to save payroll adjustments.');

    const periodRef = doc(db, PAYROLL_PERIODS, `${cid}_${period.periodKey}`);
    const docId = buildPayrollAdjustmentDocId(cid, period.periodKey, userId);
    const adjRef = doc(db, PAYROLL_ADJUSTMENTS, docId);
    const auditRef = doc(collection(db, PAYROLL_AUDIT_LOGS));
    const actorUid = this.currentUser?.id || '';
    const actorName = this.currentUser?.name || this.currentUser?.email || 'Admin';
    const nowIso = new Date().toISOString();

    const record: Omit<PayrollAdjustmentRecord, 'id'> = {
      companyId: cid,
      periodKey: period.periodKey,
      year: period.year,
      month: period.monthName,
      userId,
      otherDeductions: Number(input.otherDeductions || 0),
      reimbursements: Number(input.reimbursements || 0),
      additionalEarnings: Number(input.additionalEarnings || 0),
      absentDays: Number(input.absentDays || 0),
      approvedOvertimeHours:
        input.approvedOvertimeHours === undefined || input.approvedOvertimeHours === null
          ? null
          : Number(input.approvedOvertimeHours),
      overtimeAdjustmentHours:
        input.overtimeAdjustmentHours === undefined || input.overtimeAdjustmentHours === null
          ? null
          : Number(input.overtimeAdjustmentHours),
      overtimeAdjustmentReason: String(input.overtimeAdjustmentReason || '').trim(),
      unpaidLeaveDays: Number(input.unpaidLeaveDays || 0),
      notes: input.notes || '',
      updatedAt: nowIso,
      updatedByUid: actorUid,
    };

    await runTransaction(db, async (tx) => {
      const periodSnap = await tx.get(periodRef);
      if (periodSnap.exists() && (periodSnap.data() as any).status === 'finalized') {
        throw new Error(`Payroll period ${period.periodKey} is finalized. Reopen it before editing adjustments.`);
      }
      tx.set(adjRef, this.sanitize(record), { merge: true });
      tx.set(auditRef, this.sanitize({
        companyId: cid,
        action: 'adjustment_saved',
        periodKey: period.periodKey,
        actorUid,
        actorName,
        summary: `Updated payroll adjustment for user ${userId} in ${period.periodKey}`,
        details: {
          userId,
          otherDeductions: record.otherDeductions,
          reimbursements: record.reimbursements,
          additionalEarnings: record.additionalEarnings,
          absentDays: record.absentDays,
          approvedOvertimeHours: record.approvedOvertimeHours,
          overtimeAdjustmentHours: record.overtimeAdjustmentHours,
          overtimeAdjustmentReason: record.overtimeAdjustmentReason,
          unpaidLeaveDays: record.unpaidLeaveDays,
        },
        createdAt: nowIso,
      }));
    });
  }

  async getPayrollAdjustments(year: number, month: string): Promise<Record<string, { otherDeductions: number, reimbursements: number, absentDays: number }>> {
    const pk = monthNameToPeriodKey(year, month) || `${year}-01`;
    const res = await this.getPayrollAdjustmentsForPeriod({ periodKey: pk, year, monthName: month });
    const out: Record<string, { otherDeductions: number, reimbursements: number, absentDays: number }> = {};
    for (const [uid, adj] of Object.entries(res)) {
      out[uid] = {
        otherDeductions: adj.otherDeductions,
        reimbursements: adj.reimbursements,
        absentDays: adj.absentDays,
      };
    }
    return out;
  }

  async savePayrollAdjustment(year: number, month: string, userId: string, otherDeductions: number, reimbursements: number, absentDays: number) {
    const pk = monthNameToPeriodKey(year, month) || `${year}-01`;
    await this.savePayrollAdjustmentForPeriod(
      { periodKey: pk, year, monthName: month },
      userId,
      { otherDeductions, reimbursements, absentDays }
    );
  }

  async resetAllSystemData(): Promise<void> {
    this.ensureAdmin();
    const adminId = this.currentUser?.id;
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!adminId) throw new Error("Current admin session is invalid.");
    if (!companyId) throw new Error("Active company ID is required to reset company data.");

    const collectionsToClear = [
      ATTENDANCE,
      PROJECTS,
      SHIFTS,
      HOLIDAYS,
      BROADCASTS,
      PAYROLL_ADJUSTMENTS,
      APPROVAL_WORKFLOWS,
      EMPLOYEE_REQUESTS,
      MATERIAL_REQUESTS,
      REQUEST_SEQUENCES,
      ROTA_SHIFTS,
      'employee_pins',
      'attendance_corrections',
      'payslips',
      'checklists',
      'checklist_runs'
    ];

    const deleteDocsInChunks = async (docs: Array<{ ref: any }>) => {
      let batch = writeBatch(db);
      let count = 0;
      for (const docSnap of docs) {
        batch.delete(docSnap.ref);
        count++;
        if (count >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          count = 0;
        }
      }
      if (count > 0) {
        await batch.commit();
      }
    };
    for (const collName of collectionsToClear) {
      const snap = await getDocs(query(collection(db, collName), where('companyId', '==', companyId)));
      if (!snap.empty) {
        await deleteDocsInChunks(snap.docs as any);
      }
    }

    const privateSnap = await getDocs(query(collection(db, EMPLOYEE_PRIVATE), where('companyId', '==', companyId)));
    if (!privateSnap.empty) {
      const privToDelete = privateSnap.docs.filter(docSnap => docSnap.id !== adminId);
      if (privToDelete.length > 0) {
        await deleteDocsInChunks(privToDelete as any);
      }
    }

    const userSnap = await getDocs(query(collection(db, USERS), where('companyId', '==', companyId)));
    if (!userSnap.empty) {
      const toDelete = userSnap.docs.filter(docSnap => docSnap.id !== adminId);
      if (toDelete.length > 0) {
        await deleteDocsInChunks(toDelete as any);
      }
    }

    await setDoc(doc(db, SETTINGS, `config_${companyId}`), {
      companyId,
      standardHours: 240,
      reportFromDate: '',
      reportToDate: '',
      updatedAt: serverTimestamp(),
      updatedBy: adminId
    });
  }

  async getCompanyDetails(companyId: string): Promise<Company | null> {
    const cid = companyId.trim().toUpperCase();
    const snap = await getDoc(doc(db, COMPANIES, cid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const company = {
      id: cid,
      name: data.name || data.companyName || cid,
      companyName: data.companyName || data.name || cid,
      employeeCount: data.employeeCount ?? 0,
      ownerId: data.ownerId || '',
      createdAt: this.convertToDate(data.createdAt) || new Date(),
      updatedAt: this.convertToDate(data.updatedAt) || new Date()
    } as Company;

    // Self-healing: if the current user belongs to this company, verify and sync the employeeCount from users collection
    if (this.currentUser && (this.currentUser.companyId || '').trim().toUpperCase() === cid) {
      try {
        const q = query(collection(db, USERS), where('companyId', '==', cid));
        const usersSnap = await getDocs(q);
        const actualCount = usersSnap.size;
        company.employeeCount = actualCount;
        if (actualCount !== data.employeeCount) {
          console.log(`[Self-Healing] Syncing employee count for ${cid}: firestore stored=${data.employeeCount ?? 0}, actual=${actualCount}`);
          await updateDoc(doc(db, COMPANIES, cid), {
            employeeCount: actualCount,
            updatedAt: new Date()
          });
        }
      } catch (e) {
        console.warn("[Self-Healing] Non-fatal desync check failure:", e);
      }
    }

    return company;
  }

  async incrementEmployeeCount(companyId: string, amount: number = 1): Promise<void> {
    const cid = companyId.trim().toUpperCase();
    try {
      const compRef = doc(db, COMPANIES, cid);
      const snap = await getDoc(compRef);
      if (snap.exists()) {
        const currentCount = snap.data().employeeCount ?? 0;
        await updateDoc(compRef, {
          employeeCount: Math.max(0, currentCount + amount),
          updatedAt: new Date()
        });
      }
    } catch (e) {
      console.error("Failed to update employee count:", e);
    }
  }

  /* 📋 APPROVAL WORKFLOWS & REQUESTS */

  private mapWorkflowDoc(id: string, data: any): ApprovalWorkflow {
    return {
      id,
      companyId: data.companyId || '',
      name: data.name || '',
      description: data.description || '',
      requestCategory: (data.requestCategory || 'both') as WorkflowCategory,
      isDefault: Boolean(data.isDefault),
      active: data.active !== false,
      steps: Array.isArray(data.steps)
        ? [...data.steps].sort((a, b) => Number(a.stepOrder || 0) - Number(b.stepOrder || 0))
        : [],
      ...(data.purchasing ? { purchasing: data.purchasing } : {}),
      createdByUid: data.createdByUid || '',
      createdAt: this.convertToDate(data.createdAt) || new Date(),
      updatedAt: this.convertToDate(data.updatedAt) || new Date(),
    };
  }

  async ensureDefaultWorkflows(): Promise<ApprovalWorkflow[]> {
    this.ensureAuth();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    if (!companyId) return [];

    try {
      const existingSnap = await getDocs(
        query(collection(db, APPROVAL_WORKFLOWS), where('companyId', '==', companyId))
      );
      if (!existingSnap.empty) {
        return existingSnap.docs
          .map((d) => this.mapWorkflowDoc(d.id, d.data()))
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
      }

      if (this.currentUser?.role !== 'admin') {
        return [];
      }

      const seeds = buildDefaultWorkflowSeeds(companyId, this.currentUser.id);
      const batch = writeBatch(db);
      for (const seed of seeds) {
        const docRef = doc(collection(db, APPROVAL_WORKFLOWS));
        batch.set(
          docRef,
          this.sanitize({
            ...seed,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
      await batch.commit();

      const seededSnap = await getDocs(
        query(collection(db, APPROVAL_WORKFLOWS), where('companyId', '==', companyId))
      );
      return seededSnap.docs
        .map((d) => this.mapWorkflowDoc(d.id, d.data()))
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
    } catch (error) {
      this.handleFirestoreError(error, OperationType.LIST, APPROVAL_WORKFLOWS);
    }
  }

  async getApprovalWorkflows(category?: RequestCategory): Promise<ApprovalWorkflow[]> {
    const all = await this.ensureDefaultWorkflows();
    if (!category) return all;
    return all.filter((w) => w.requestCategory === category || w.requestCategory === 'both');
  }

  async saveApprovalWorkflow(workflow: Partial<ApprovalWorkflow>): Promise<string> {
    this.ensureAdmin();
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    const name = (workflow.name || '').trim();
    if (name.length < 2 || name.length > 120) {
      throw new Error('Workflow name must be between 2 and 120 characters.');
    }

    const requestCategory: WorkflowCategory = workflow.requestCategory || 'both';
    const rawSteps = Array.isArray(workflow.steps) ? workflow.steps : [];
    if (rawSteps.length === 0 || rawSteps.length > 10) {
      throw new Error('A workflow must have between 1 and 10 approval steps.');
    }

    const normalizedSteps: WorkflowStep[] = rawSteps.map((step, index) => {
      const title = (step.title || '').trim();
      if (!title) {
        throw new Error(`Step ${index + 1} requires a step title.`);
      }
      return {
        id: step.id || `step-${Date.now()}-${index + 1}`,
        stepOrder: index + 1,
        title: title.slice(0, 120),
        requiredRole: step.requiredRole as ApprovalRole,
        ...(step.specificUserId ? { specificUserId: step.specificUserId } : {}),
        ...(step.specificUserName ? { specificUserName: step.specificUserName } : {}),
        allowAdminOverride: Boolean(step.allowAdminOverride),
        ...(step.handlesPurchasing && requestCategory !== 'employee' ? { handlesPurchasing: true } : {}),
        ...(typeof step.slaHours === 'number' && step.slaHours > 0 ? { slaHours: step.slaHours } : {}),
      };
    });

    const purchasing = purchasingHandlersOf(normalizedSteps);
    const isDefault = Boolean(workflow.isDefault);
    const active = workflow.active !== false;
    const targetRef = workflow.id
      ? doc(db, APPROVAL_WORKFLOWS, workflow.id)
      : doc(collection(db, APPROVAL_WORKFLOWS));

    try {
      const existingAll = await getDocs(
        query(collection(db, APPROVAL_WORKFLOWS), where('companyId', '==', companyId))
      );

      const batch = writeBatch(db);
      if (isDefault) {
        existingAll.docs.forEach((d) => {
          if (d.id === targetRef.id) return;
          const dCat = d.data()?.requestCategory;
          const overlaps =
            requestCategory === 'both' ||
            dCat === 'both' ||
            dCat === requestCategory;
          if (overlaps && d.data()?.isDefault) {
            batch.update(d.ref, {
              isDefault: false,
              updatedAt: serverTimestamp(),
            });
          }
        });
      }

      if (workflow.id) {
        const currentSnap = await getDoc(targetRef);
        if (!currentSnap.exists()) {
          throw new Error('Workflow not found.');
        }
        batch.update(
          targetRef,
          this.sanitize({
            companyId,
            name,
            description: (workflow.description || '').trim().slice(0, 500),
            requestCategory,
            isDefault,
            active,
            steps: normalizedSteps,
            purchasing: purchasing || deleteField(),
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        batch.set(
          targetRef,
          this.sanitize({
            companyId,
            name,
            description: (workflow.description || '').trim().slice(0, 500),
            requestCategory,
            isDefault,
            active,
            steps: normalizedSteps,
            ...(purchasing ? { purchasing } : {}),
            createdByUid: this.currentUser!.id,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      await batch.commit();
      return targetRef.id;
    } catch (error) {
      this.handleFirestoreError(error, workflow.id ? OperationType.UPDATE : OperationType.CREATE, `${APPROVAL_WORKFLOWS}/${targetRef.id}`);
    }
  }

  async deleteApprovalWorkflow(workflowId: string): Promise<void> {
    this.ensureAdmin();
    try {
      await deleteDoc(doc(db, APPROVAL_WORKFLOWS, workflowId));
    } catch (error) {
      this.handleFirestoreError(error, OperationType.DELETE, `${APPROVAL_WORKFLOWS}/${workflowId}`);
    }
  }

  private mapRequestDoc<T extends EmployeeRequest | MaterialRequest>(id: string, data: any): T {
    return {
      ...data,
      id,
      createdAt: this.convertToDate(data.createdAt) || new Date(),
      updatedAt: this.convertToDate(data.updatedAt) || new Date(),
      completedAt: this.convertToDate(data.completedAt),
    } as T;
  }

  private async fetchRequestsForUser<T extends EmployeeRequest | MaterialRequest>(collName: string): Promise<T[]> {
    this.ensureAuth();
    const user = this.currentUser!;
    const rawCompanyId = (user.companyId || '').trim();
    const companyId = rawCompanyId.toUpperCase();
    if (!companyId) return [];

    try {
      if (
        user.role === 'admin' ||
        (collName === MATERIAL_REQUESTS && canUserUploadMaterialQuotations(user))
      ) {
        const queryCompanyId = rawCompanyId || companyId;
        const snap = await getDocs(
          query(collection(db, collName), where('companyId', '==', queryCompanyId))
        );
        return snap.docs
          .map((d) => this.mapRequestDoc<T>(d.id, d.data()))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }

      const queryCompanyId = rawCompanyId || companyId;
      const [mineSnap, viewerSnap] = await Promise.all([
        getDocs(query(collection(db, collName), where('companyId', '==', queryCompanyId), where('requesterId', '==', user.id))),
        getDocs(query(collection(db, collName), where('companyId', '==', queryCompanyId), where('viewerUids', 'array-contains', user.id))),
      ]);

      const byId = new Map<string, T>();
      for (const snap of [mineSnap, viewerSnap]) {
        for (const d of snap.docs) {
          const mapped = this.mapRequestDoc<T>(d.id, d.data());
          if ((mapped.companyId || '').trim().toUpperCase() === companyId) {
            byId.set(d.id, mapped);
          }
        }
      }

      return Array.from(byId.values()).sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
      );
    } catch (error) {
      this.handleFirestoreError(error, OperationType.LIST, collName);
    }
  }

  async getEmployeeRequests(): Promise<EmployeeRequest[]> {
    return this.fetchRequestsForUser<EmployeeRequest>(EMPLOYEE_REQUESTS);
  }

  async getMaterialRequests(): Promise<MaterialRequest[]> {
    return this.fetchRequestsForUser<MaterialRequest>(MATERIAL_REQUESTS);
  }

  async syncOpenRequestsViewerUids(targetCompanyId?: string): Promise<void> {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const companyId = (targetCompanyId || this.currentUser.companyId || '').trim().toUpperCase();
    if (!companyId) return;

    try {
      const [staff, empSnap, matSnap] = await Promise.all([
        this.getCompanyStaffDirectory(),
        getDocs(query(collection(db, EMPLOYEE_REQUESTS), where('companyId', '==', companyId))),
        getDocs(query(collection(db, MATERIAL_REQUESTS), where('companyId', '==', companyId))),
      ]);

      const staffById = new Map(staff.map((u) => [u.id, u]));
      const batch = writeBatch(db);
      let count = 0;

      for (const d of empSnap.docs) {
        const data = d.data();
        if (data.status !== 'pending') continue;
        const rawSteps = Array.isArray(data.steps) ? data.steps : [];
        const requester = staffById.get(data.requesterId);
        const manager = requester?.managerId ? staffById.get(requester.managerId) : undefined;
        let stepsChanged = false;

        const syncedSteps = rawSteps.map((step: any) => {
          const isUnactedManagerStep =
            step &&
            step.requiredRole === 'employee_manager' &&
            (step.status === 'pending' || step.status === 'waiting') &&
            !step.actorUid;

          if (!isUnactedManagerStep || !manager) {
            return step;
          }

          if (step.specificUserId !== manager.id || step.specificUserName !== manager.name) {
            stepsChanged = true;
            return {
              ...step,
              specificUserId: manager.id,
              specificUserName: manager.name || '',
            };
          }
          return step;
        });

        const currentIdx = typeof data.currentStepIndex === 'number' ? data.currentStepIndex : 0;
        const activeStep = syncedSteps[currentIdx];
        const nextCurrentSpecificUserId =
          activeStep && typeof activeStep.specificUserId === 'string' && activeStep.specificUserId.trim()
            ? activeStep.specificUserId.trim()
            : null;
        const prevCurrentSpecificUserId =
          typeof data.currentStepSpecificUserId === 'string' && data.currentStepSpecificUserId.trim()
            ? data.currentStepSpecificUserId.trim()
            : null;
        const currentSpecificChanged = nextCurrentSpecificUserId !== prevCurrentSpecificUserId;

        const updatedViewers = computeViewerUids(data.requesterId, syncedSteps, staff, 'employee');
        const currentViewers = Array.isArray(data.viewerUids) ? data.viewerUids : [];
        const viewersChanged =
          updatedViewers.length !== currentViewers.length ||
          updatedViewers.some((uid, idx) => currentViewers[idx] !== uid);

        if (stepsChanged || currentSpecificChanged || viewersChanged) {
          batch.update(d.ref, {
            ...(stepsChanged ? { steps: syncedSteps } : {}),
            ...(currentSpecificChanged ? { currentStepSpecificUserId: nextCurrentSpecificUserId } : {}),
            ...(viewersChanged ? { viewerUids: updatedViewers } : {}),
            updatedAt: serverTimestamp(),
          });
          count++;
        }
      }

      for (const d of matSnap.docs) {
        const data = d.data();
        if (data.status !== 'pending') continue;
        const steps = Array.isArray(data.steps) ? data.steps : [];
        const updatedViewers = computeViewerUids(data.requesterId, steps, staff, 'material');
        const currentViewers = Array.isArray(data.viewerUids) ? data.viewerUids : [];
        const changed =
          updatedViewers.length !== currentViewers.length ||
          updatedViewers.some((uid, idx) => currentViewers[idx] !== uid);
        if (changed) {
          batch.update(d.ref, {
            viewerUids: updatedViewers,
            updatedAt: serverTimestamp(),
          });
          count++;
        }
      }

      if (count > 0) {
        await batch.commit();
      }
    } catch (err) {
      console.warn('[Non-fatal] Failed syncing viewerUids for pending requests:', err);
    }
  }

  private async resolveRequestProjectAndWorkflow(
    category: RequestCategory,
    requestedProjectId: string | undefined,
    requestedProjectName: string | undefined,
    requestedWorkflowId: string
  ): Promise<{
    workflow: ApprovalWorkflow;
    projectId?: string;
    projectName?: string;
  }> {
    const user = this.currentUser!;
    const companyId = (user.companyId || '').trim().toUpperCase();
    const isAdminUser = user.role === 'admin' || user.email === 'kinan88m@gmail.com';

    const [companyProjects, companyWorkflows] = await Promise.all([
      this.getProjects(),
      this.getApprovalWorkflows(),
    ]);

    const assignedProjects = getUserAssignedProjects(user.id, companyProjects);
    let selectedProject: Project | null = null;

    if (!isAdminUser && assignedProjects.length === 0) {
      throw new Error('You must be assigned to a project by an administrator before submitting requests.');
    }

    if (requestedProjectId && requestedProjectId.trim()) {
      selectedProject = companyProjects.find((p) => p.id === requestedProjectId.trim()) || null;
      if (!selectedProject) {
        throw new Error('Selected project does not exist in your company.');
      }
      if (!isAdminUser && !selectedProject.assignedUserIds.includes(user.id)) {
        throw new Error('PERMISSION_DENIED: You are not assigned to the selected project.');
      }
    } else if (assignedProjects.length === 1) {
      selectedProject = assignedProjects[0];
    } else if (!isAdminUser && assignedProjects.length > 1) {
      throw new Error('Please select one of your assigned projects before submitting.');
    } else if (isAdminUser && companyProjects.length > 0) {
      throw new Error('Please select a project / worksite before submitting.');
    }

    const projectResolution = resolveWorkflowForProject(
      category,
      selectedProject?.id,
      companyProjects,
      companyWorkflows
    );

    let effectiveWorkflowId = (requestedWorkflowId || '').trim();
    if (projectResolution.workflow) {
      effectiveWorkflowId = projectResolution.workflow.id;
    }

    if (!effectiveWorkflowId) {
      throw new Error('No active approval workflow is available for this request.');
    }

    const wfSnap = await getDoc(doc(db, APPROVAL_WORKFLOWS, effectiveWorkflowId));
    if (!wfSnap.exists()) {
      throw new Error('Selected approval workflow no longer exists.');
    }
    const workflow = this.mapWorkflowDoc(wfSnap.id, wfSnap.data());
    if ((workflow.companyId || '').trim().toUpperCase() !== companyId) {
      throw new Error('Selected workflow belongs to a different company.');
    }
    if (!workflow.active) {
      throw new Error('Selected approval workflow is inactive.');
    }
    if (workflow.requestCategory !== category && workflow.requestCategory !== 'both') {
      throw new Error(
        category === 'employee'
          ? 'Selected workflow is not enabled for Employee Requests.'
          : 'Selected workflow is not enabled for Material Requests.'
      );
    }

    return {
      workflow,
      projectId: selectedProject?.id || undefined,
      projectName: selectedProject?.name || requestedProjectName || undefined,
    };
  }

  private isPermissionDeniedError(error: unknown): boolean {
    const code = (error as any)?.code || '';
    const msg = error instanceof Error ? error.message : String(error || '');
    return (
      code === 'permission-denied' ||
      msg.includes('Missing or insufficient permissions') ||
      msg.includes('PERMISSION_DENIED')
    );
  }

  private async commitRequestWithSequence(
    category: RequestCategory,
    collName: string,
    ruleCompanyId: string,
    basePayload: Record<string, any>
  ): Promise<{ id: string; requestCode: string }> {
    const seqDocId = buildRequestSequenceDocId(ruleCompanyId, category);
    const seqRef = doc(db, REQUEST_SEQUENCES, seqDocId);
    const reqRef = doc(collection(db, collName));
    let generatedRequestCode = generateRequestCode(category);

    try {
      await runTransaction(db, async (tx) => {
        const seqSnap = await tx.get(seqRef);
        const nextSeq = seqSnap.exists() ? Number(seqSnap.data()?.lastNumber || 0) + 1 : 1;
        generatedRequestCode = formatSequenceRequestCode(category, nextSeq);

        if (seqSnap.exists()) {
          tx.update(seqRef, {
            lastNumber: nextSeq,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(seqRef, {
            companyId: ruleCompanyId,
            category,
            lastNumber: nextSeq,
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(
          reqRef,
          this.sanitize({
            ...basePayload,
            requestCode: generatedRequestCode,
          })
        );
      });

      return { id: reqRef.id, requestCode: generatedRequestCode };
    } catch (txError) {
      if (!this.isPermissionDeniedError(txError)) {
        throw txError;
      }

      // Check if request_sequences itself lacks rules (e.g. external Firebase project before Console rules sync)
      let seqDenied = false;
      try {
        await getDoc(seqRef);
      } catch (seqCheckErr) {
        if (this.isPermissionDeniedError(seqCheckErr)) {
          seqDenied = true;
        }
      }

      if (!seqDenied) {
        throw txError;
      }

      console.warn(
        `[Requests] request_sequences permission denied; falling back to collection sequence scan for ${collName}. Please update Firestore Rules to enable atomic counters.`
      );
      const existing = await this.fetchRequestsForUser<EmployeeRequest | MaterialRequest>(collName).catch(() => []);
      const maxSeq = extractMaxSequenceNumber(
        existing.map((r) => r.requestCode),
        category
      );
      generatedRequestCode = formatSequenceRequestCode(category, maxSeq + 1);
      await setDoc(
        reqRef,
        this.sanitize({
          ...basePayload,
          requestCode: generatedRequestCode,
        })
      );
      return { id: reqRef.id, requestCode: generatedRequestCode };
    }
  }

  async createEmployeeRequest(input: {
    workflowId: string;
    requestType: EmployeeRequestType;
    title: string;
    description: string;
    priority: RequestPriority;
    requestDate?: string;
    projectId?: string;
    projectName?: string;
    startDate?: string;
    endDate?: string;
    amount?: number;
    currency?: string;
    leaveCategory?: string;
  }): Promise<EmployeeRequest> {
    this.ensureAuth();
    const user = this.currentUser!;
    const companyId = (user.companyId || '').trim().toUpperCase();
    const title = (input.title || '').trim();
    if (title.length < 2 || title.length > 160) {
      throw new Error('Request title must be between 2 and 160 characters.');
    }

    const effectiveRequestDate = formatLocalDateYmd(parseLocalDateYmd(input.requestDate));
    const cleanStartDate = input.requestType === 'leave' ? (input.startDate || '').trim() : '';
    const cleanEndDate = input.requestType === 'leave' ? (input.endDate || '').trim() : '';
    if (input.requestType === 'leave') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanStartDate) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanEndDate)) {
        throw new Error('Start date and end date are required for Leave requests.');
      }
      if (cleanEndDate < cleanStartDate) {
        throw new Error('End date cannot be earlier than start date.');
      }
    }

    const { workflow, projectId, projectName } = await this.resolveRequestProjectAndWorkflow(
      'employee',
      input.projectId,
      input.projectName,
      input.workflowId
    );

    const staff = await this.getCompanyStaffDirectory();
    const requesterRecord = staff.find((s) => s.id === user.id) || user;
    const assignedManager = requesterRecord.managerId
      ? staff.find((s) => s.id === requesterRecord.managerId)
      : undefined;
    const requesterManagerId = assignedManager?.id || requesterRecord.managerId || undefined;
    const requesterManagerName = assignedManager?.name || requesterRecord.managerName || undefined;

    const requiresUnassignedManager = workflow.steps.some(
      (s) =>
        s.requiredRole === 'employee_manager' &&
        !s.specificUserId &&
        !requesterManagerId &&
        !s.allowAdminOverride
    );
    if (requiresUnassignedManager) {
      throw new Error(
        'No Employee Manager is assigned in your profile. Please ask your company administrator to assign your manager before submitting.'
      );
    }

    const initialized = initializeRequestStepsFromWorkflow(workflow, {
      requesterManagerId,
      requesterManagerName,
    });
    const viewerUids = computeViewerUids(user.id, initialized.steps, staff, 'employee');
    const ruleCompanyId = (user.companyId || '').trim() || companyId;

    const basePayload: Record<string, any> = {
      companyId: ruleCompanyId,
      category: 'employee' as const,
      requestType: input.requestType,
      requesterId: user.id,
      requesterName: user.name || user.email,
      requesterEmployeeId: user.employeeId || '',
      requesterDepartment: user.department || '',
      workflowId: workflow.id,
      workflowName: workflow.name,
      title,
      description: (input.description || '').trim().slice(0, 2000),
      priority: input.priority || 'normal',
      requestDate: effectiveRequestDate,
      ...(projectId ? { projectId } : {}),
      ...(projectName ? { projectName } : {}),
      ...(cleanStartDate ? { startDate: cleanStartDate } : {}),
      ...(cleanEndDate ? { endDate: cleanEndDate } : {}),
      ...(typeof input.amount === 'number' && !Number.isNaN(input.amount) && input.amount > 0
        ? { amount: input.amount, currency: input.currency || 'SAR' }
        : {}),
      ...(input.leaveCategory ? { leaveCategory: input.leaveCategory } : {}),
      status: 'pending' as const,
      ...initialized,
      viewerUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      const { id, requestCode } = await this.commitRequestWithSequence(
        'employee',
        EMPLOYEE_REQUESTS,
        ruleCompanyId,
        basePayload
      );

      const created: EmployeeRequest = {
        ...basePayload,
        requestCode,
        id,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as EmployeeRequest;

      const plans = buildNewRequestNotifications(created, staff);
      await this.persistAndDispatchNotificationPlans(plans, companyId, user);

      return created;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.CREATE, EMPLOYEE_REQUESTS);
    }
  }

  async createMaterialRequest(input: {
    workflowId: string;
    requestType: MaterialRequestType;
    title: string;
    description: string;
    priority: RequestPriority;
    requestDate?: string;
    projectId?: string;
    projectName?: string;
    neededByDate?: string;
    deliveryLocation?: string;
    currency?: string;
    items: MaterialRequestItem[];
    attachments?: Array<Pick<RequestAttachment, 'name' | 'mimeType' | 'sizeBytes' | 'dataUrl'>>;
  }): Promise<MaterialRequest> {
    this.ensureAuth();
    const user = this.currentUser!;
    const companyId = (user.companyId || '').trim().toUpperCase();
    const title = (input.title || '').trim();
    if (title.length < 2 || title.length > 160) {
      throw new Error('Request title must be between 2 and 160 characters.');
    }
    const effectiveRequestDate = formatLocalDateYmd(parseLocalDateYmd(input.requestDate));
    if (!isValidMaterialDeliveryDate(input.neededByDate, parseLocalDateYmd(effectiveRequestDate))) {
      throw new Error('Delivery date must be at least 3 days after the request date.');
    }

    const cleanItems = (input.items || [])
      .map((item, idx) => ({
        id: item.id || `item-${idx + 1}`,
        name: (item.name || '').trim(),
        ...(item.sku?.trim() ? { sku: item.sku.trim().slice(0, 64) } : {}),
        quantity: Number(item.quantity),
        unit: (item.unit || 'pcs').trim().slice(0, 24),
        ...(typeof item.estimatedUnitCost === 'number' && !Number.isNaN(item.estimatedUnitCost) && item.estimatedUnitCost >= 0
          ? { estimatedUnitCost: item.estimatedUnitCost }
          : {}),
        ...(item.notes?.trim() ? { notes: item.notes.trim().slice(0, 240) } : {}),
      }))
      .filter((item) => item.name.length > 0);

    if (cleanItems.length === 0) {
      throw new Error('Please add at least one material line item.');
    }
    if (cleanItems.length > MAX_MATERIAL_ITEMS) {
      throw new Error(`Material requests cannot exceed ${MAX_MATERIAL_ITEMS} line items.`);
    }
    if (cleanItems.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0)) {
      throw new Error('Each material item must have a positive quantity.');
    }

    const nowIso = new Date().toISOString();
    const cleanAttachments: RequestAttachment[] = (input.attachments || [])
      .slice(0, MAX_MATERIAL_ATTACHMENTS)
      .filter((att) => att && att.dataUrl && att.name)
      .map((att, idx) => ({
        id: `att-${Date.now()}-${idx + 1}`,
        name: att.name.trim().slice(0, 140),
        mimeType: (att.mimeType || 'application/octet-stream').slice(0, 100),
        sizeBytes: Number(att.sizeBytes || att.dataUrl.length),
        dataUrl: att.dataUrl,
        uploadedByUid: user.id,
        uploadedByName: user.name || user.email,
        uploadedAt: nowIso,
      }));

    if (cleanAttachments.some((a) => a.dataUrl.length > 290 * 1024)) {
      throw new Error('One of the attached files exceeds the maximum allowed size (~190 KB).');
    }

    const { workflow, projectId, projectName } = await this.resolveRequestProjectAndWorkflow(
      'material',
      input.projectId,
      input.projectName,
      input.workflowId
    );

    const staff = await this.getCompanyStaffDirectory();
    const initialized = initializeRequestStepsFromWorkflow(workflow);
    const viewerUids = computeViewerUids(user.id, workflow.steps, staff, 'material');
    const totalEstimatedCost = calculateMaterialTotalCost(cleanItems);
    const ruleCompanyId = (user.companyId || '').trim() || companyId;

    const basePayload: Record<string, any> = {
      companyId: ruleCompanyId,
      category: 'material' as const,
      requestType: input.requestType,
      requesterId: user.id,
      requesterName: user.name || user.email,
      requesterEmployeeId: user.employeeId || '',
      requesterDepartment: user.department || '',
      workflowId: workflow.id,
      workflowName: workflow.name,
      title,
      description: (input.description || '').trim().slice(0, 2000),
      priority: input.priority || 'normal',
      requestDate: effectiveRequestDate,
      ...(projectId ? { projectId } : {}),
      ...(projectName ? { projectName } : {}),
      ...(input.neededByDate ? { neededByDate: input.neededByDate } : {}),
      ...(input.deliveryLocation?.trim() ? { deliveryLocation: input.deliveryLocation.trim().slice(0, 200) } : {}),
      items: cleanItems,
      totalEstimatedCost,
      currency: input.currency || 'SAR',
      ...(cleanAttachments.length > 0 ? { attachments: cleanAttachments } : {}),
      // Copied exactly as the admin saved it: the rules refuse anything else
      ...(workflow.purchasing ? { purchasing: workflow.purchasing } : {}),
      status: 'pending' as const,
      ...initialized,
      viewerUids,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (JSON.stringify(basePayload).length > 880_000) {
      throw new Error('Total attachment size exceeds document limit. Please attach fewer or smaller files.');
    }

    try {
      const { id, requestCode } = await this.commitRequestWithSequence(
        'material',
        MATERIAL_REQUESTS,
        ruleCompanyId,
        basePayload
      );

      const created: MaterialRequest = {
        ...basePayload,
        requestCode,
        id,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as MaterialRequest;

      const plans = buildNewRequestNotifications(created, staff);
      await this.persistAndDispatchNotificationPlans(plans, companyId, user);

      return created;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.CREATE, MATERIAL_REQUESTS);
    }
  }

  async uploadMaterialQuotation(
    requestId: string,
    input: {
      vendorName?: string;
      notes?: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      dataUrl: string;
    }
  ): Promise<MaterialRequest> {
    this.ensureAuth();
    const user = this.currentUser!;
    if (!input.dataUrl || !input.fileName) {
      throw new Error('Please choose a valid quotation file.');
    }

    const reqRef = doc(db, MATERIAL_REQUESTS, requestId);
    try {
      let updatedDoc: MaterialRequest | null = null;
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Material request record was not found.');
        }
        const current = this.mapRequestDoc<MaterialRequest>(snap.id, snap.data());
        if (!canUserHandlePurchasing(current, user)) {
          throw new Error('PERMISSION_DENIED: Only the person responsible for quotations on this request can upload them.');
        }
        if (current.status !== 'pending' && current.status !== 'approved') {
          throw new Error('Quotations cannot be added to rejected or cancelled requests.');
        }
        const existing = Array.isArray(current.quotations) ? current.quotations : [];
        if (existing.length >= MAX_MATERIAL_QUOTATIONS) {
          throw new Error(`Maximum of ${MAX_MATERIAL_QUOTATIONS} quotations reached for this request.`);
        }

        const newQuotation: MaterialQuotation = {
          id: `quo-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          ...(input.vendorName?.trim() ? { vendorName: input.vendorName.trim().slice(0, 120) } : {}),
          ...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 300) } : {}),
          fileName: input.fileName.trim().slice(0, 140),
          mimeType: (input.mimeType || 'application/octet-stream').slice(0, 100),
          sizeBytes: Number(input.sizeBytes || input.dataUrl.length),
          dataUrl: input.dataUrl,
          uploadedByUid: user.id,
          uploadedByName: user.name || user.email,
          uploadedAt: new Date().toISOString(),
        };

        const nextQuotations = [...existing, newQuotation];
        const estimatedBytes =
          JSON.stringify(current.attachments || []).length +
          JSON.stringify(nextQuotations).length +
          JSON.stringify(current.invoice || {}).length;
        if (estimatedBytes > 880_000) {
          throw new Error('Combined attachments and quotations exceed storage limit. Please upload a smaller file.');
        }

        tx.update(
          reqRef,
          this.sanitize({
            quotations: nextQuotations,
            updatedAt: serverTimestamp(),
          })
        );
        updatedDoc = {
          ...current,
          quotations: nextQuotations,
          updatedAt: new Date(),
        };
      });

      return updatedDoc!;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${MATERIAL_REQUESTS}/${requestId}`);
    }
  }

  async removeMaterialQuotation(requestId: string, quotationId: string): Promise<MaterialRequest> {
    this.ensureAuth();
    const user = this.currentUser!;

    const reqRef = doc(db, MATERIAL_REQUESTS, requestId);
    try {
      let updatedDoc: MaterialRequest | null = null;
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Material request record was not found.');
        }
        const current = this.mapRequestDoc<MaterialRequest>(snap.id, snap.data());
        if (!canUserHandlePurchasing(current, user)) {
          throw new Error('PERMISSION_DENIED: Only the person responsible for quotations on this request can remove them.');
        }
        if (current.status !== 'pending' && current.status !== 'approved') {
          throw new Error('Cannot modify quotations on a closed request.');
        }
        const existing = Array.isArray(current.quotations) ? current.quotations : [];
        const nextQuotations = existing.filter((q) => q.id !== quotationId);
        tx.update(reqRef, {
          quotations: nextQuotations,
          updatedAt: serverTimestamp(),
        });
        updatedDoc = {
          ...current,
          quotations: nextQuotations,
          updatedAt: new Date(),
        };
      });
      return updatedDoc!;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${MATERIAL_REQUESTS}/${requestId}`);
    }
  }

  async setMaterialSingleSource(
    requestId: string,
    isSingleSource: boolean,
    reason?: string
  ): Promise<MaterialRequest> {
    this.ensureAdmin();
    const user = this.currentUser!;
    const reqRef = doc(db, MATERIAL_REQUESTS, requestId);

    try {
      let updatedDoc: MaterialRequest | null = null;
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Material request record was not found.');
        }
        const current = this.mapRequestDoc<MaterialRequest>(snap.id, snap.data());
        if (current.status !== 'pending' && current.status !== 'approved') {
          throw new Error('Single source setting cannot be changed on rejected or cancelled requests.');
        }

        const cleanReason = (reason || '').trim().slice(0, 500);
        const nowIso = new Date().toISOString();
        const patch = {
          isSingleSource: Boolean(isSingleSource),
          singleSourceReason: isSingleSource ? cleanReason : '',
          singleSourceByUid: isSingleSource ? user.id : '',
          singleSourceByName: isSingleSource ? user.name || user.email : '',
          singleSourceAt: isSingleSource ? nowIso : '',
          updatedAt: serverTimestamp(),
        };

        tx.update(reqRef, patch);
        updatedDoc = {
          ...current,
          isSingleSource: Boolean(isSingleSource),
          singleSourceReason: isSingleSource ? cleanReason : undefined,
          singleSourceByUid: isSingleSource ? user.id : undefined,
          singleSourceByName: isSingleSource ? user.name || user.email : undefined,
          singleSourceAt: isSingleSource ? nowIso : undefined,
          updatedAt: new Date(),
        };
      });
      return updatedDoc!;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${MATERIAL_REQUESTS}/${requestId}`);
    }
  }

  async uploadMaterialInvoice(
    requestId: string,
    input: {
      name: string;
      mimeType: string;
      sizeBytes: number;
      dataUrl: string;
    }
  ): Promise<MaterialRequest> {
    this.ensureAuth();
    const user = this.currentUser!;
    if (!input.dataUrl || !input.name) {
      throw new Error('Please choose a valid invoice file.');
    }

    const reqRef = doc(db, MATERIAL_REQUESTS, requestId);
    try {
      let updatedDoc: MaterialRequest | null = null;
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Material request record was not found.');
        }
        const current = this.mapRequestDoc<MaterialRequest>(snap.id, snap.data());
        if (user.role !== 'admin' && !canUserHandlePurchasing(current, user)) {
          throw new Error('PERMISSION_DENIED: Only an administrator or the person responsible for quotations on this request can upload the invoice.');
        }
        if (current.status !== 'approved') {
          throw new Error('Invoice upload is only allowed after the material request is fully approved.');
        }

        const invoiceObj: RequestAttachment = {
          id: `inv-${Date.now()}`,
          name: input.name.trim().slice(0, 140),
          mimeType: (input.mimeType || 'application/octet-stream').slice(0, 100),
          sizeBytes: Number(input.sizeBytes || input.dataUrl.length),
          dataUrl: input.dataUrl,
          uploadedByUid: user.id,
          uploadedByName: user.name || user.email,
          uploadedAt: new Date().toISOString(),
        };

        const estimatedBytes =
          JSON.stringify(current.attachments || []).length +
          JSON.stringify(current.quotations || []).length +
          JSON.stringify(invoiceObj).length;
        if (estimatedBytes > 880_000) {
          throw new Error('Combined attachments, quotations, and invoice exceed storage limit. Please upload a smaller file.');
        }

        tx.update(
          reqRef,
          this.sanitize({
            invoice: invoiceObj,
            updatedAt: serverTimestamp(),
          })
        );
        updatedDoc = {
          ...current,
          invoice: invoiceObj,
          updatedAt: new Date(),
        };
      });
      return updatedDoc!;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${MATERIAL_REQUESTS}/${requestId}`);
    }
  }

  async decideRequest(
    category: RequestCategory,
    requestId: string,
    decision: 'approve' | 'reject',
    note?: string
  ): Promise<void> {
    this.ensureAuth();
    const user = this.currentUser!;
    const collName = category === 'employee' ? EMPLOYEE_REQUESTS : MATERIAL_REQUESTS;
    const reqRef = doc(db, collName, requestId);

    try {
      let beforeRequest: EmployeeRequest | MaterialRequest | null = null;
      let transitionResult: ReturnType<typeof applyStepDecision> | null = null;

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Request record was not found.');
        }
        const current = this.mapRequestDoc<EmployeeRequest | MaterialRequest>(snap.id, snap.data());
        const transition = applyStepDecision(current, user, decision, note);
        beforeRequest = current;
        transitionResult = transition;

        const updatePayload: Record<string, any> = {
          status: transition.status,
          currentStepIndex: transition.currentStepIndex,
          currentStepTitle: transition.currentStepTitle,
          currentStepRole: transition.currentStepRole,
          currentStepSpecificUserId: transition.currentStepSpecificUserId,
          currentStepAllowAdminOverride: transition.currentStepAllowAdminOverride,
          steps: transition.steps,
          updatedAt: serverTimestamp(),
        };
        if (transition.rejectionReason) {
          updatePayload.rejectionReason = transition.rejectionReason;
        }
        if (transition.completedNow) {
          updatePayload.completedAt = serverTimestamp();
        }
        tx.update(reqRef, this.sanitize(updatePayload));
      });

      if (beforeRequest && transitionResult) {
        const staff = await this.getCompanyStaffDirectory();
        const plans = buildDecisionNotifications(beforeRequest, transitionResult, user, staff);
        await this.persistAndDispatchNotificationPlans(plans, (beforeRequest as any).companyId || user.companyId || '', user);
      }
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${collName}/${requestId}`);
    }
  }

  async returnRequestForCorrection(
    category: RequestCategory,
    requestId: string,
    note: string
  ): Promise<void> {
    this.ensureAuth();
    const user = this.currentUser!;
    const collName = category === 'employee' ? EMPLOYEE_REQUESTS : MATERIAL_REQUESTS;
    const reqRef = doc(db, collName, requestId);

    try {
      let beforeRequest: EmployeeRequest | MaterialRequest | null = null;
      let transitionResult: ReturnType<typeof applyStepReturnForCorrection> | null = null;

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Request record was not found.');
        }
        const current = this.mapRequestDoc<EmployeeRequest | MaterialRequest>(snap.id, snap.data());
        const transition = applyStepReturnForCorrection(current, user, note);
        beforeRequest = current;
        transitionResult = transition;

        tx.update(
          reqRef,
          this.sanitize({
            status: transition.status,
            currentStepIndex: transition.currentStepIndex,
            currentStepTitle: transition.currentStepTitle,
            currentStepRole: transition.currentStepRole,
            currentStepSpecificUserId: transition.currentStepSpecificUserId,
            currentStepAllowAdminOverride: transition.currentStepAllowAdminOverride,
            steps: transition.steps,
            returnReason: transition.returnReason,
            returnedByUid: transition.returnedByUid,
            returnedByName: transition.returnedByName,
            returnedAt: transition.returnedAt,
            updatedAt: serverTimestamp(),
          })
        );
      });

      if (beforeRequest && transitionResult) {
        const staff = await this.getCompanyStaffDirectory();
        const plans = buildReturnForCorrectionNotifications(beforeRequest, transitionResult, user, staff);
        await this.persistAndDispatchNotificationPlans(plans, (beforeRequest as any).companyId || user.companyId || '', user);
      }
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${collName}/${requestId}`);
    }
  }

  async resubmitCorrectedRequest(
    category: RequestCategory,
    requestId: string,
    input:
      | {
          category: 'employee';
          requestType: EmployeeRequestType;
          title: string;
          description: string;
          requestDate?: string;
          startDate?: string;
          endDate?: string;
          leaveCategory?: string;
          resubmissionNote?: string;
        }
      | {
          category: 'material';
          title: string;
          description: string;
          requestDate?: string;
          neededByDate?: string;
          deliveryLocation?: string;
          items: MaterialRequestItem[];
          attachments?: Array<Pick<RequestAttachment, 'id' | 'name' | 'mimeType' | 'sizeBytes' | 'dataUrl' | 'uploadedByUid' | 'uploadedByName' | 'uploadedAt'>>;
          resubmissionNote?: string;
        }
  ): Promise<EmployeeRequest | MaterialRequest> {
    this.ensureAuth();
    const user = this.currentUser!;
    const collName = category === 'employee' ? EMPLOYEE_REQUESTS : MATERIAL_REQUESTS;
    const reqRef = doc(db, collName, requestId);

    const title = (input.title || '').trim();
    if (title.length < 2 || title.length > 160) {
      throw new Error('Request title must be between 2 and 160 characters.');
    }
    const cleanDescription = (input.description || '').trim().slice(0, 2000);
    const effectiveRequestDate = formatLocalDateYmd(parseLocalDateYmd(input.requestDate));

    let empPatch: Record<string, any> | null = null;
    let matPatch: Record<string, any> | null = null;

    if (input.category === 'employee') {
      const cleanStartDate = input.requestType === 'leave' ? (input.startDate || '').trim() : '';
      const cleanEndDate = input.requestType === 'leave' ? (input.endDate || '').trim() : '';
      if (input.requestType === 'leave') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanStartDate) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanEndDate)) {
          throw new Error('Start date and end date are required for Leave requests.');
        }
        if (cleanEndDate < cleanStartDate) {
          throw new Error('End date cannot be earlier than start date.');
        }
      }
      empPatch = {
        requestType: input.requestType,
        title,
        description: cleanDescription,
        requestDate: effectiveRequestDate,
        startDate: cleanStartDate ? cleanStartDate : deleteField(),
        endDate: cleanEndDate ? cleanEndDate : deleteField(),
        ...(hasWorkplaceFeatures(this.currentUser?.companyId)
          ? { leaveCategory: input.requestType === 'leave' && input.leaveCategory ? input.leaveCategory : deleteField() }
          : {}),
      };
    } else {
      if (!isValidMaterialDeliveryDate(input.neededByDate, parseLocalDateYmd(effectiveRequestDate))) {
        throw new Error('Delivery date must be at least 3 days after the request date.');
      }
      const cleanItems = (input.items || [])
        .map((item, idx) => ({
          id: item.id || `item-${idx + 1}`,
          name: (item.name || '').trim(),
          ...(item.sku?.trim() ? { sku: item.sku.trim().slice(0, 64) } : {}),
          quantity: Number(item.quantity),
          unit: (item.unit || 'pcs').trim().slice(0, 24),
          ...(typeof item.estimatedUnitCost === 'number' && !Number.isNaN(item.estimatedUnitCost) && item.estimatedUnitCost >= 0
            ? { estimatedUnitCost: item.estimatedUnitCost }
            : {}),
          ...(item.notes?.trim() ? { notes: item.notes.trim().slice(0, 240) } : {}),
        }))
        .filter((item) => item.name.length > 0);

      if (cleanItems.length === 0) {
        throw new Error('Please add at least one material line item.');
      }
      if (cleanItems.length > MAX_MATERIAL_ITEMS) {
        throw new Error(`Material requests cannot exceed ${MAX_MATERIAL_ITEMS} line items.`);
      }
      if (cleanItems.some((item) => !Number.isFinite(item.quantity) || item.quantity <= 0)) {
        throw new Error('Each material item must have a positive quantity.');
      }

      const nowIso = new Date().toISOString();
      const cleanAttachments: RequestAttachment[] = (input.attachments || [])
        .slice(0, MAX_MATERIAL_ATTACHMENTS)
        .filter((att) => att && att.dataUrl && att.name)
        .map((att, idx) => ({
          id: att.id && !att.id.startsWith('draft-att-') ? att.id : `att-${Date.now()}-${idx + 1}`,
          name: att.name.trim().slice(0, 140),
          mimeType: (att.mimeType || 'application/octet-stream').slice(0, 100),
          sizeBytes: Number(att.sizeBytes || att.dataUrl.length),
          dataUrl: att.dataUrl,
          uploadedByUid: att.uploadedByUid || user.id,
          uploadedByName: att.uploadedByName || user.name || user.email,
          uploadedAt: att.uploadedAt || nowIso,
        }));

      if (cleanAttachments.some((a) => a.dataUrl.length > 290 * 1024)) {
        throw new Error('One of the attached files exceeds the maximum allowed size (~190 KB).');
      }

      const totalEstimatedCost = calculateMaterialTotalCost(cleanItems);
      matPatch = {
        title,
        description: cleanDescription,
        requestDate: effectiveRequestDate,
        ...(input.neededByDate ? { neededByDate: input.neededByDate } : {}),
        ...(input.deliveryLocation !== undefined
          ? input.deliveryLocation.trim()
            ? { deliveryLocation: input.deliveryLocation.trim().slice(0, 200) }
            : { deliveryLocation: deleteField() }
          : {}),
        items: cleanItems,
        totalEstimatedCost,
        attachments: cleanAttachments.length > 0 ? cleanAttachments : deleteField(),
      };
    }

    try {
      let updatedRecord: EmployeeRequest | MaterialRequest | null = null;

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Request record was not found.');
        }
        const current = this.mapRequestDoc<EmployeeRequest | MaterialRequest>(snap.id, snap.data());
        if (current.category !== input.category) {
          throw new Error('Request category mismatch.');
        }

        const transition = applyRequesterCorrectionResubmit(current, user, input.resubmissionNote);
        const fieldPatch = input.category === 'employee' ? empPatch! : matPatch!;

        if (input.category === 'material') {
          const estimatedBytes =
            JSON.stringify((matPatch!.attachments === deleteField() ? [] : matPatch!.attachments) || []).length +
            JSON.stringify((current as MaterialRequest).quotations || []).length +
            JSON.stringify((current as MaterialRequest).invoice || {}).length;
          if (estimatedBytes > 880_000) {
            throw new Error('Total attachment size exceeds document limit. Please attach fewer or smaller files.');
          }
        }

        const txPayload: Record<string, any> = {
          ...fieldPatch,
          status: transition.status,
          steps: transition.steps,
          resubmissionNote: transition.resubmissionNote ? transition.resubmissionNote : deleteField(),
          resubmittedAt: transition.resubmittedAt,
          updatedAt: serverTimestamp(),
        };

        tx.update(reqRef, this.sanitize(txPayload));

        updatedRecord = {
          ...current,
          ...(input.category === 'employee'
            ? {
                requestType: input.requestType,
                title,
                description: cleanDescription,
                requestDate: effectiveRequestDate,
                startDate: input.requestType === 'leave' ? (input.startDate || '').trim() : undefined,
                endDate: input.requestType === 'leave' ? (input.endDate || '').trim() : undefined,
              }
            : {
                title,
                description: cleanDescription,
                requestDate: effectiveRequestDate,
                neededByDate: input.neededByDate || (current as MaterialRequest).neededByDate,
                deliveryLocation: input.deliveryLocation?.trim() || undefined,
                items: matPatch!.items,
                totalEstimatedCost: matPatch!.totalEstimatedCost,
                attachments: matPatch!.attachments === deleteField() ? undefined : matPatch!.attachments,
              }),
          status: 'pending',
          steps: transition.steps,
          resubmissionNote: transition.resubmissionNote,
          resubmittedAt: transition.resubmittedAt,
          updatedAt: new Date(),
        } as EmployeeRequest | MaterialRequest;
      });

      if (updatedRecord) {
        const staff = await this.getCompanyStaffDirectory();
        const plans = buildResubmittedForCorrectionNotifications(updatedRecord, user, staff);
        await this.persistAndDispatchNotificationPlans(plans, (updatedRecord as any).companyId || user.companyId || '', user);
      }

      return updatedRecord!;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${collName}/${requestId}`);
    }
  }

  async cancelRequest(category: RequestCategory, requestId: string): Promise<void> {
    this.ensureAuth();
    const user = this.currentUser!;
    const collName = category === 'employee' ? EMPLOYEE_REQUESTS : MATERIAL_REQUESTS;
    const reqRef = doc(db, collName, requestId);

    try {
      let beforeRequest: EmployeeRequest | MaterialRequest | null = null;

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reqRef);
        if (!snap.exists()) {
          throw new Error('Request record was not found.');
        }
        const current = this.mapRequestDoc<EmployeeRequest | MaterialRequest>(snap.id, snap.data());
        beforeRequest = current;
        const transition = applyCancellation(current, user.id, user.role === 'admin');
        tx.update(
          reqRef,
          this.sanitize({
            ...transition,
            completedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      });

      if (beforeRequest) {
        const staff = await this.getCompanyStaffDirectory();
        const plans = buildCancellationNotifications(beforeRequest, user, staff);
        await this.persistAndDispatchNotificationPlans(plans, (beforeRequest as any).companyId || user.companyId || '', user);
      }
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${collName}/${requestId}`);
    }
  }

  /* 🔔 IN-APP NOTIFICATIONS, EMAIL ALERTS & OPTIONAL PUSH */

  private async persistAndDispatchNotificationPlans(
    plans: NotificationDispatchPlan[],
    companyId: string,
    actor: User
  ): Promise<void> {
    if (!plans.length) return;
    const cid = (companyId || actor.companyId || '').trim().toUpperCase();

    // 1) Persist in-app notifications in Firestore (non-blocking if a sub-step warns)
    try {
      const batch = writeBatch(db);
      let count = 0;
      for (const plan of plans) {
        for (const recipient of plan.recipients) {
          const notifRef = doc(collection(db, NOTIFICATIONS));
          batch.set(
            notifRef,
            this.sanitize({
              companyId: cid,
              recipientUid: recipient.uid,
              senderUid: actor.id,
              senderName: actor.name || actor.email,
              type: plan.type,
              title: plan.title.slice(0, 200),
              message: plan.message.slice(0, 500),
              requestId: plan.requestId,
              requestCode: plan.requestCode,
              requestCategory: plan.requestCategory,
              link: plan.link.slice(0, 300),
              read: false,
              createdAt: serverTimestamp(),
            })
          );
          count++;
        }
      }
      if (count > 0) {
        await batch.commit();
      }
    } catch (err) {
      console.warn('[Non-fatal] Failed saving in-app notification records:', err);
    }

    // 2) Dispatch email alerts + optional web push via authenticated server route.
    // The client sends ONLY the event reference; the server validates authorization,
    // derives recipients & content from Firestore, and loads push_subscriptions via Admin SDK.
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;

      await Promise.allSettled(
        plans.map((plan) =>
          this.fetchApi('/api/notifications/dispatch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              type: plan.type,
              requestId: plan.requestId,
              requestCategory: plan.requestCategory,
            }),
          })
        )
      );
    } catch (err) {
      console.warn('[Non-fatal] Notification dispatch failed:', err);
    }
  }

  subscribeToNotifications(
    userId: string,
    onUpdate: (items: AppNotification[]) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const companyId = (this.currentUser?.companyId || '').trim().toUpperCase();
    const q = companyId
      ? query(
          collection(db, NOTIFICATIONS),
          where('companyId', '==', companyId),
          where('recipientUid', '==', userId)
        )
      : query(collection(db, NOTIFICATIONS), where('recipientUid', '==', userId));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const data = d.data() as any;
            return {
              ...data,
              id: d.id,
              createdAt: this.convertToDate(data.createdAt) || new Date(),
              readAt: this.convertToDate(data.readAt),
            } as AppNotification;
          })
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, 40);
        onUpdate(list);
      },
      (error) => {
        console.warn('Notifications listener warning:', error);
        if (onError) onError(error);
      }
    );
  }

  subscribeToPendingApprovalsCount(
    user: User,
    onCount: (count: number) => void,
    onError?: (err: Error) => void
  ): Unsubscribe {
    const rawCid = (user.companyId || '').trim();
    const cid = rawCid.toUpperCase();
    if (!cid) {
      onCount(0);
      return () => {};
    }

    let empDocs: EmployeeRequest[] = [];
    let matDocs: MaterialRequest[] = [];

    const recompute = () => {
      const total = [...empDocs, ...matDocs].filter((req) => canUserActOnRequest(req, user)).length;
      onCount(total);
    };

    const queryCid = rawCid || cid;
    const empQuery =
      user.role === 'admin'
        ? query(collection(db, EMPLOYEE_REQUESTS), where('companyId', '==', queryCid))
        : query(
            collection(db, EMPLOYEE_REQUESTS),
            where('companyId', '==', queryCid),
            where('viewerUids', 'array-contains', user.id)
          );

    const matQuery =
      user.role === 'admin'
        ? query(collection(db, MATERIAL_REQUESTS), where('companyId', '==', queryCid))
        : query(
            collection(db, MATERIAL_REQUESTS),
            where('companyId', '==', queryCid),
            where('viewerUids', 'array-contains', user.id)
          );

    const unsubEmp = onSnapshot(
      empQuery,
      (snap) => {
        empDocs = snap.docs
          .map((d) => this.mapRequestDoc<EmployeeRequest>(d.id, d.data()))
          .filter((r) => (r.companyId || '').trim().toUpperCase() === cid);
        recompute();
      },
      (error) => {
        console.warn('Employee approvals count listener warning:', error);
        if (onError) onError(error);
      }
    );

    const unsubMat = onSnapshot(
      matQuery,
      (snap) => {
        matDocs = snap.docs
          .map((d) => this.mapRequestDoc<MaterialRequest>(d.id, d.data()))
          .filter((r) => (r.companyId || '').trim().toUpperCase() === cid);
        recompute();
      },
      (error) => {
        console.warn('Material approvals count listener warning:', error);
        if (onError) onError(error);
      }
    );

    return () => {
      unsubEmp();
      unsubMat();
    };
  }

  async markNotificationRead(notificationId: string): Promise<void> {
    this.ensureAuth();
    try {
      await updateDoc(doc(db, NOTIFICATIONS, notificationId), {
        read: true,
        readAt: serverTimestamp(),
      });
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, `${NOTIFICATIONS}/${notificationId}`);
    }
  }

  async markAllNotificationsRead(notificationIds: string[]): Promise<void> {
    this.ensureAuth();
    if (!notificationIds.length) return;
    try {
      const batch = writeBatch(db);
      for (const nid of notificationIds.slice(0, 100)) {
        batch.update(doc(db, NOTIFICATIONS, nid), {
          read: true,
          readAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (error) {
      this.handleFirestoreError(error, OperationType.UPDATE, NOTIFICATIONS);
    }
  }

  private async fetchApi(url: string, init: RequestInit = {}): Promise<Response> {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) {
      throw new Error('Authentication required.');
    }
    const buildHeaders = (token: string) => {
      const headers = new Headers(init.headers || {});
      headers.set('X-Firebase-Auth', token);
      return headers;
    };

    let resp = await fetch(url, { ...init, headers: buildHeaders(idToken) });
    if (resp.status === 401 && auth.currentUser) {
      const freshToken = await auth.currentUser.getIdToken(true);
      if (freshToken) {
        resp = await fetch(url, { ...init, headers: buildHeaders(freshToken) });
      }
    } else if (resp.status >= 500 && resp.status <= 504) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      const retryToken = (await auth.currentUser?.getIdToken()) || idToken;
      resp = await fetch(url, { ...init, headers: buildHeaders(retryToken) });
    }
    return resp;
  }

  private async extractApiError(resp: Response, fallback: string): Promise<string> {
    const raw = await resp.text().catch(() => '');
    try {
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed?.error) return String(parsed.error);
      if (parsed?.message) return String(parsed.message);
    } catch {
      // Non-JSON body (e.g., proxy HTML)
    }
    const snippet = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    return snippet ? `${fallback} (HTTP ${resp.status}: ${snippet})` : `${fallback} (HTTP ${resp.status}).`;
  }

  async getNotificationCapabilities(): Promise<NotificationCapabilities> {
    if (!auth.currentUser) {
      return { emailConfigured: false, emailProvider: 'none', pushConfigured: false, pushPersistent: false, vapidPublicKey: null };
    }
    const resp = await this.fetchApi('/api/notifications/capabilities');
    if (!resp.ok) {
      throw new Error(await this.extractApiError(resp, 'Failed to fetch notification capabilities'));
    }
    return resp.json();
  }

  async sendTestEmailAlert(): Promise<{ ok: boolean; emailProvider: string; sentTo: string }> {
    const resp = await this.fetchApi('/api/notifications/test-email', {
      method: 'POST',
    });
    if (!resp.ok) {
      throw new Error(await this.extractApiError(resp, 'Failed to send test email alert'));
    }
    return resp.json();
  }

  async sendTestPushAlert(
    subscription: { endpoint: string; p256dh: string; auth: string },
    delaySeconds = 0
  ): Promise<{ ok: boolean; pushPersistent?: boolean }> {
    const resp = await this.fetchApi('/api/notifications/test-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ subscription, delaySeconds }),
    });
    if (!resp.ok) {
      const msg = await this.extractApiError(resp, 'Failed to send test push notification');
      const err: any = new Error(msg);
      if (msg.includes('410') || msg.includes('404')) err.stale = true;
      throw err;
    }
    return resp.json();
  }

  async getOwnPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    this.ensureAuth();
    const user = this.currentUser!;
    try {
      const snap = await getDocs(
        query(collection(db, PUSH_SUBSCRIPTIONS), where('userId', '==', user.id))
      );
      return snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as any),
        createdAt: this.convertToDate(d.data().createdAt) || new Date(),
        updatedAt: this.convertToDate(d.data().updatedAt),
      })) as PushSubscriptionRecord[];
    } catch (error) {
      this.handleFirestoreError(error, OperationType.LIST, PUSH_SUBSCRIPTIONS);
    }
  }

  async savePushSubscription(input: { endpoint: string; p256dh: string; auth: string }): Promise<string> {
    this.ensureAuth();
    const user = this.currentUser!;
    const companyId = (user.companyId || '').trim().toUpperCase();
    // Deterministic safe doc ID per user + endpoint hash
    let hash = 0;
    for (let i = 0; i < input.endpoint.length; i++) {
      hash = (hash * 31 + input.endpoint.charCodeAt(i)) >>> 0;
    }
    const docId = `${user.id}_${hash.toString(36)}`.slice(0, 120);
    const ref = doc(db, PUSH_SUBSCRIPTIONS, docId);

    try {
      const ownSnap = await getDocs(
        query(collection(db, PUSH_SUBSCRIPTIONS), where('userId', '==', user.id))
      );
      const existingDoc = ownSnap.docs.find((d) => d.id === docId);

      if (existingDoc) {
        await updateDoc(
          ref,
          this.sanitize({
            userId: user.id,
            companyId,
            endpoint: input.endpoint.slice(0, 1000),
            p256dh: input.p256dh.slice(0, 300),
            auth: input.auth.slice(0, 200),
            userAgent: (typeof navigator !== 'undefined' ? navigator.userAgent : '').slice(0, 300),
            enabled: true,
            createdAt: existingDoc.data()?.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        await setDoc(
          ref,
          this.sanitize({
            userId: user.id,
            companyId,
            endpoint: input.endpoint.slice(0, 1000),
            p256dh: input.p256dh.slice(0, 300),
            auth: input.auth.slice(0, 200),
            userAgent: (typeof navigator !== 'undefined' ? navigator.userAgent : '').slice(0, 300),
            enabled: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
      return docId;
    } catch (error) {
      this.handleFirestoreError(error, OperationType.WRITE, `${PUSH_SUBSCRIPTIONS}/${docId}`);
    }
  }

  async deleteOwnPushSubscriptions(): Promise<void> {
    this.ensureAuth();
    const user = this.currentUser!;
    try {
      const snap = await getDocs(
        query(collection(db, PUSH_SUBSCRIPTIONS), where('userId', '==', user.id))
      );
      if (snap.empty) return;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    } catch (error) {
      this.handleFirestoreError(error, OperationType.DELETE, PUSH_SUBSCRIPTIONS);
    }
  }

  getRecommendedRules(): string {
    return `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // Global default deny catch-all
    match /{document=**} {
      allow read, write: if false;
    }

    // --- Core auth & caller helpers (low-expression single-lookup design) ---
    function isAuthenticated() {
      return request.auth != null;
    }

    function isSuperAdmin() {
      return request.auth != null &&
        request.auth.token.email == "kinan88m@gmail.com" &&
        request.auth.token.email_verified == true;
    }

    function isOwnAuthEmail(email) {
      return request.auth != null &&
        email is string &&
        request.auth.token.email is string &&
        email.lower() == request.auth.token.email.lower();
    }

    function callerDocPath() {
      return /databases/$(database)/documents/users/$(request.auth.uid);
    }

    function callerExists() {
      return request.auth != null && exists(callerDocPath());
    }

    function callerData() {
      return get(callerDocPath()).data;
    }

    function isActiveData(u) {
      return (!('disabled' in u) || u.disabled != true) &&
        (!('activationStatus' in u) || u.activationStatus == 'active');
    }

    // A shared clock-in tablet: a device, not a person
    function isTabletData(u) {
      return u.get('isKiosk', false) == true && u.role != 'admin';
    }

    function isPendingData(u) {
      return 'activationStatus' in u && u.activationStatus == 'pending';
    }

    function hasSameCompany(u, cid) {
      return cid is string &&
        cid.size() > 0 &&
        'companyId' in u &&
        u.companyId is string &&
        u.companyId == cid;
    }

    function isActiveMemberData(u, cid) {
      return isActiveData(u) && hasSameCompany(u, cid);
    }

    function isActiveAdminData(u, cid) {
      return isActiveData(u) && u.role == 'admin' && hasSameCompany(u, cid);
    }

    function isActivePurchaseRepData(u, cid) {
      return isActiveData(u) &&
        hasSameCompany(u, cid) &&
        'workflowRoles' in u &&
        u.workflowRoles is list &&
        ('purchase_representative' in u.workflowRoles || 'procurement_officer' in u.workflowRoles);
    }

    function membershipDocPath(cid) {
      return /databases/$(database)/documents/company_memberships/$(cid + '_' + request.auth.uid);
    }

    function isNotDisabledCaller() {
      return !callerExists() || isActiveData(callerData());
    }

    function hasActiveMembership(cid) {
      return request.auth != null &&
        cid is string &&
        cid.size() > 0 &&
        exists(membershipDocPath(cid)) &&
        get(membershipDocPath(cid)).data.status == 'active' &&
        get(membershipDocPath(cid)).data.userId == request.auth.uid &&
        get(membershipDocPath(cid)).data.companyId == cid;
    }

    function isActiveMembershipAdmin(cid) {
      return hasActiveMembership(cid) &&
        get(membershipDocPath(cid)).data.role == 'admin';
    }

    function isActiveCompanyMember(cid) {
      return isAuthenticated() && (
        isSuperAdmin() ||
        (callerExists() && isActiveMemberData(callerData(), cid)) ||
        (isNotDisabledCaller() && (hasActiveMembership(cid) || ownsCompany(cid)))
      );
    }

    function isCompanyAdmin(cid) {
      return isAuthenticated() && (
        isSuperAdmin() ||
        (callerExists() && isActiveAdminData(callerData(), cid)) ||
        (isNotDisabledCaller() && (isActiveMembershipAdmin(cid) || ownsCompany(cid)))
      );
    }

    function targetUserBelongsToCompany(uid, cid) {
      return (
        exists(/databases/$(database)/documents/users/$(uid)) &&
        hasSameCompany(get(/databases/$(database)/documents/users/$(uid)).data, cid)
      ) || (
        exists(/databases/$(database)/documents/company_memberships/$(cid + '_' + uid)) &&
        get(/databases/$(database)/documents/company_memberships/$(cid + '_' + uid)).data.status == 'active' &&
        get(/databases/$(database)/documents/company_memberships/$(cid + '_' + uid)).data.companyId == cid
      ) || (
        cid is string &&
        cid.size() > 0 &&
        exists(/databases/$(database)/documents/companies/$(cid)) &&
        get(/databases/$(database)/documents/companies/$(cid)).data.ownerId == uid
      );
    }

    function ownsCompany(cid) {
      return request.auth != null &&
        cid is string &&
        cid.size() > 0 &&
        exists(/databases/$(database)/documents/companies/$(cid)) &&
        get(/databases/$(database)/documents/companies/$(cid)).data.ownerId == request.auth.uid;
    }

    function isInternalCompany(cid) {
      return cid == 'ABSAR' || (
        exists(/databases/$(database)/documents/subscriptions/$(cid)) &&
        get(/databases/$(database)/documents/subscriptions/$(cid)).data.isInternal == true &&
        get(/databases/$(database)/documents/subscriptions/$(cid)).data.status == 'internal'
      );
    }

    function isSubRecordOperational(s) {
      return ('planId' in s && s.planId == 'free' && 'isFree' in s && s.isFree == true && s.status == 'active' && 'maxActiveUsers' in s && s.maxActiveUsers is int && s.maxActiveUsers > 0 && s.maxActiveUsers <= 5) ||
        (s.status == 'active' && 'paidThroughTs' in s && s.paidThroughTs is timestamp && request.time <= s.paidThroughTs) ||
        (s.status == 'grace_period' && 'gracePeriodEndTs' in s && s.gracePeriodEndTs is timestamp && request.time <= s.gracePeriodEndTs) ||
        (s.status == 'cancelled' && 'paidThroughTs' in s && s.paidThroughTs is timestamp && request.time <= s.paidThroughTs);
    }

    function isCompanySubAllowed(cid) {
      return isInternalCompany(cid) || (
        exists(/databases/$(database)/documents/subscriptions/$(cid)) &&
        isSubRecordOperational(get(/databases/$(database)/documents/subscriptions/$(cid)).data)
      );
    }

    function isValidId(id) {
      return id is string && id.size() > 0 && id.size() <= 128 && id.matches('^[a-zA-Z0-9_-]+$');
    }

    function isValidCompanyId(cid) {
      return cid is string && cid.size() >= 1 && cid.size() <= 64 && cid.matches('^[a-zA-Z0-9_-]+$');
    }

    function sensitiveUserFields() {
      return [
        'grossSalary', 'basicSalary', 'housingAllowance', 'otherAllowances',
        'fixedDeductions', 'standardHours', 'disableOvertime', 'overtimeEligible', 'disableDeductions',
        'iqamaNumber', 'bankCode', 'ibanNumber', 'mobileNumber', 'joiningDate',
        'leavingDate', 'contractualMonthlyHours', 'contractualDailyHours', 'standardHoursUnit',
        'isOnLeave', 'leaveStartDate', 'leaveEndDate', 'annualLeaveDays'
      ];
    }

    function selfEditablePrivateFields() {
      return ['iqamaNumber', 'bankCode', 'ibanNumber', 'updatedAt'];
    }

    function isValidEmployeePrivateDoc(data, id) {
      return data.keys().hasAll(['userId', 'companyId']) &&
        data.keys().hasOnly([
          'userId', 'companyId',
          'grossSalary', 'basicSalary', 'housingAllowance', 'otherAllowances',
          'fixedDeductions', 'standardHours', 'disableOvertime', 'overtimeEligible', 'disableDeductions',
          'iqamaNumber', 'bankCode', 'ibanNumber', 'mobileNumber', 'joiningDate',
          'leavingDate', 'contractualMonthlyHours', 'contractualDailyHours', 'standardHoursUnit',
          'isOnLeave', 'leaveStartDate', 'leaveEndDate', 'annualLeaveDays', 'updatedAt'
        ]) &&
        data.userId == id &&
        isValidCompanyId(data.companyId) &&
        (!('grossSalary' in data) || (data.grossSalary is number && data.grossSalary >= 0)) &&
        (!('basicSalary' in data) || (data.basicSalary is number && data.basicSalary >= 0)) &&
        (!('housingAllowance' in data) || (data.housingAllowance is number && data.housingAllowance >= 0)) &&
        (!('otherAllowances' in data) || (data.otherAllowances is number && data.otherAllowances >= 0)) &&
        (!('fixedDeductions' in data) || (data.fixedDeductions is number && data.fixedDeductions >= 0)) &&
        (!('standardHours' in data) || (data.standardHours is number && data.standardHours >= 0 && data.standardHours <= 744)) &&
        (!('contractualMonthlyHours' in data) || data.contractualMonthlyHours == null || (data.contractualMonthlyHours is number && data.contractualMonthlyHours >= 0 && data.contractualMonthlyHours <= 744)) &&
        (!('contractualDailyHours' in data) || data.contractualDailyHours == null || (data.contractualDailyHours is number && data.contractualDailyHours >= 0 && data.contractualDailyHours <= 24)) &&
        (!('standardHoursUnit' in data) || data.standardHoursUnit == null || data.standardHoursUnit in ['daily', 'monthly', 'unknown']) &&
        (!('disableOvertime' in data) || data.disableOvertime is bool) &&
        (!('overtimeEligible' in data) || data.overtimeEligible == null || data.overtimeEligible is bool) &&
        (!('disableDeductions' in data) || data.disableDeductions is bool) &&
        (!('isOnLeave' in data) || data.isOnLeave is bool) &&
        (!('annualLeaveDays' in data) || data.annualLeaveDays == null || (data.annualLeaveDays is number && data.annualLeaveDays >= 0 && data.annualLeaveDays <= 365)) &&
        (!('iqamaNumber' in data) || data.iqamaNumber == null || (data.iqamaNumber is string && data.iqamaNumber.size() <= 32)) &&
        (!('bankCode' in data) || data.bankCode == null || (data.bankCode is string && data.bankCode.size() <= 20)) &&
        (!('ibanNumber' in data) || data.ibanNumber == null || (data.ibanNumber is string && data.ibanNumber.size() <= 40)) &&
        (!('mobileNumber' in data) || data.mobileNumber == null || (data.mobileNumber is string && data.mobileNumber.size() <= 40)) &&
        (!('joiningDate' in data) || data.joiningDate == null || (data.joiningDate is string && data.joiningDate.size() <= 20)) &&
        (!('leavingDate' in data) || data.leavingDate == null || (data.leavingDate is string && data.leavingDate.size() <= 20)) &&
        (!('leaveStartDate' in data) || data.leaveStartDate == null || (data.leaveStartDate is string && data.leaveStartDate.size() <= 20)) &&
        (!('leaveEndDate' in data) || data.leaveEndDate == null || (data.leaveEndDate is string && data.leaveEndDate.size() <= 20));
    }

    // --- Domain validators ---
    function isValidWorkflowDoc(data) {
      return data.keys().hasAll([
          'companyId', 'name', 'requestCategory', 'isDefault',
          'active', 'steps', 'createdAt', 'updatedAt'
        ]) &&
        data.keys().hasOnly([
          'companyId', 'name', 'description', 'requestCategory',
          'isDefault', 'active', 'steps', 'createdByUid', 'createdAt', 'updatedAt'
        ]) &&
        isValidCompanyId(data.companyId) &&
        data.name is string && data.name.size() >= 2 && data.name.size() <= 120 &&
        (!('description' in data) || (data.description is string && data.description.size() <= 500)) &&
        data.requestCategory in ['employee', 'material', 'both'] &&
        data.isDefault is bool &&
        data.active is bool &&
        data.steps is list && data.steps.size() >= 1 && data.steps.size() <= 10;
    }

    function isValidProjectDoc(data) {
      return data.keys().hasAll(['companyId', 'name', 'geofence', 'assignedUserIds']) &&
        isValidCompanyId(data.companyId) &&
        data.name is string && data.name.size() >= 1 && data.name.size() <= 150 &&
        data.geofence is map &&
        data.assignedUserIds is list && data.assignedUserIds.size() <= 1000 &&
        (!('employeeWorkflowId' in data) || (data.employeeWorkflowId is string && data.employeeWorkflowId.size() <= 128)) &&
        (!('materialWorkflowId' in data) || (data.materialWorkflowId is string && data.materialWorkflowId.size() <= 128));
    }

    function isValidEmployeeType(t) {
      return t in [
        'leave', 'housing_allowance', 'salary_advance', 'business_trip',
        'training_request', 'medical_reimbursement', 'vacation_settlement',
        'asset_equipment', 'letter_request', 'change_bank_account',
        'position_transfer', 'end_of_service', 'other', 'loan_advance',
        'salary_certificate', 'overtime_adjustment', 'shift_change',
        'expense_claim', 'general'
      ];
    }

    function isValidLeaveDatesIfLeave(data) {
      return data.requestType != 'leave' || (
        'startDate' in data && data.startDate is string && data.startDate.size() == 10 &&
        'endDate' in data && data.endDate is string && data.endDate.size() == 10 &&
        data.endDate >= data.startDate
      );
    }

    function isStepRoutingLocked(newData, oldData) {
      return newData.currentStepIndex == oldData.currentStepIndex &&
        newData.currentStepTitle == oldData.currentStepTitle &&
        newData.currentStepRole == oldData.currentStepRole &&
        newData.currentStepAllowAdminOverride == oldData.currentStepAllowAdminOverride &&
        (
          (!('currentStepSpecificUserId' in oldData) && (!('currentStepSpecificUserId' in newData) || newData.currentStepSpecificUserId == null)) ||
          ('currentStepSpecificUserId' in oldData && newData.currentStepSpecificUserId == oldData.currentStepSpecificUserId)
        );
    }

    function isOwnerMigration(newData, oldData, u) {
      return newData.diff(oldData).affectedKeys().hasOnly(['companyId']) &&
        isCompanyAdmin(oldData.companyId) &&
        ownsCompany(oldData.companyId) &&
        ownsCompany(newData.companyId);
    }

    function isValidBaseRequestCreate(data, expectedCategory) {
      return data.keys().hasAll([
          'requestCode', 'companyId', 'category', 'requestType',
          'requesterId', 'requesterName', 'requesterEmployeeId', 'requesterDepartment',
          'workflowId', 'workflowName', 'title', 'description', 'priority',
          'status', 'currentStepIndex', 'currentStepTitle', 'currentStepRole',
          'currentStepAllowAdminOverride', 'steps', 'viewerUids', 'createdAt', 'updatedAt'
        ]) &&
        data.requestCode is string && data.requestCode.size() >= 3 && data.requestCode.size() <= 32 &&
        isValidCompanyId(data.companyId) &&
        data.category == expectedCategory &&
        data.requesterId == request.auth.uid &&
        data.requesterName is string && data.requesterName.size() >= 1 && data.requesterName.size() <= 150 &&
        data.requesterEmployeeId is string && data.requesterEmployeeId.size() <= 64 &&
        data.requesterDepartment is string && data.requesterDepartment.size() <= 100 &&
        data.workflowId is string && data.workflowId.size() >= 1 && data.workflowId.size() <= 128 &&
        data.workflowName is string && data.workflowName.size() >= 1 && data.workflowName.size() <= 120 &&
        data.title is string && data.title.size() >= 2 && data.title.size() <= 160 &&
        data.description is string && data.description.size() <= 2000 &&
        data.priority in ['low', 'normal', 'high', 'urgent'] &&
        data.status == 'pending' &&
        data.currentStepIndex == 0 &&
        data.currentStepTitle is string && data.currentStepTitle.size() >= 1 && data.currentStepTitle.size() <= 120 &&
        data.currentStepRole in ['employee_manager', 'supervisor', 'project_manager', 'projects_director', 'hr_manager', 'finance_manager', 'procurement_officer', 'purchase_representative', 'store_manager', 'ceo', 'admin'] &&
        data.currentStepAllowAdminOverride is bool &&
        data.steps is list && data.steps.size() >= 1 && data.steps.size() <= 10 &&
        data.steps[0].status == 'pending' &&
        data.viewerUids is list && data.viewerUids.size() >= 1 && data.viewerUids.size() <= 50 &&
        request.auth.uid in data.viewerUids &&
        (!('requestDate' in data) || (data.requestDate is string && data.requestDate.size() <= 20)) &&
        data.createdAt == request.time &&
        data.updatedAt == request.time;
    }

    function isEffectiveAdminInCompany(cid, u) {
      return (u != null && isActiveAdminData(u, cid)) ||
        (isNotDisabledCaller() && (isActiveMembershipAdmin(cid) || ownsCompany(cid)));
    }

    function canActData(reqData, u) {
      let cid = reqData.companyId;
      return ('currentStepSpecificUserId' in reqData &&
         reqData.currentStepSpecificUserId is string &&
         reqData.currentStepSpecificUserId == request.auth.uid) ||
        ((reqData.currentStepAllowAdminOverride == true || reqData.currentStepRole == 'admin') &&
         isEffectiveAdminInCompany(cid, u)) ||
        (u != null && hasSameCompany(u, cid) && 'workflowRoles' in u && u.workflowRoles is list && reqData.currentStepRole in u.workflowRoles) ||
        (hasActiveMembership(cid) && 'workflowRoles' in get(membershipDocPath(cid)).data && get(membershipDocPath(cid)).data.workflowRoles is list && reqData.currentStepRole in get(membershipDocPath(cid)).data.workflowRoles);
    }

    function isValidRequestDecision(newData, oldData, u) {
      let keys = newData.diff(oldData).affectedKeys();
      return keys.hasOnly([
          'status', 'currentStepIndex', 'currentStepTitle', 'currentStepRole',
          'currentStepSpecificUserId', 'currentStepAllowAdminOverride', 'steps',
          'rejectionReason', 'returnReason', 'returnedByUid', 'returnedByName',
          'returnedAt', 'completedAt', 'updatedAt'
        ]) && (
          (
            newData.status == 'cancelled' &&
            newData.currentStepIndex == -1 &&
            (oldData.requesterId == request.auth.uid || isEffectiveAdminInCompany(oldData.companyId, u))
          ) ||
          (
            oldData.status == 'pending' &&
            newData.status in ['pending', 'approved', 'rejected'] &&
            canActData(oldData, u) &&
            (newData.status != 'rejected' || (
              'rejectionReason' in newData &&
              newData.rejectionReason is string &&
              newData.rejectionReason.size() >= 1 &&
              newData.rejectionReason.size() <= 1000
            ))
          ) ||
          (
            oldData.status == 'pending' &&
            newData.status == 'returned' &&
            canActData(oldData, u) &&
            isStepRoutingLocked(newData, oldData) &&
            'returnReason' in newData &&
            newData.returnReason is string &&
            newData.returnReason.size() >= 1 &&
            newData.returnReason.size() <= 1000
          )
        );
    }

    function isValidRequestResubmit(newData, oldData) {
      let keys = newData.diff(oldData).affectedKeys();
      return oldData.status == 'returned' &&
        oldData.requesterId == request.auth.uid &&
        newData.status == 'pending' &&
        isStepRoutingLocked(newData, oldData) &&
        newData.currentStepIndex >= 0 &&
        newData.currentStepIndex < newData.steps.size() &&
        newData.steps[newData.currentStepIndex].status == 'pending' &&
        newData.title is string && newData.title.size() >= 2 && newData.title.size() <= 160 &&
        newData.description is string && newData.description.size() <= 2000 &&
        (!('requestDate' in newData) || (newData.requestDate is string && newData.requestDate.size() <= 20)) &&
        (!('resubmissionNote' in newData) || (newData.resubmissionNote is string && newData.resubmissionNote.size() <= 1000)) &&
        (
          (
            oldData.category == 'employee' &&
            keys.hasOnly([
              'title', 'description', 'requestDate', 'requestType', 'startDate', 'endDate',
              'amount', 'currency', 'leaveCategory', 'status', 'steps',
              'resubmissionNote', 'resubmittedAt', 'updatedAt'
            ]) &&
            isValidEmployeeType(newData.requestType) &&
            isValidLeaveDatesIfLeave(newData)
          ) ||
          (
            oldData.category == 'material' &&
            keys.hasOnly([
              'title', 'description', 'requestDate', 'neededByDate', 'deliveryLocation',
              'items', 'totalEstimatedCost', 'attachments', 'status', 'steps',
              'resubmissionNote', 'resubmittedAt', 'updatedAt'
            ]) &&
            newData.items is list && newData.items.size() >= 1 && newData.items.size() <= 50 &&
            newData.totalEstimatedCost is number && newData.totalEstimatedCost >= 0 &&
            (!('attachments' in newData) || (newData.attachments is list && newData.attachments.size() <= 3))
          )
        );
    }

    function isValidRequestUpdateForUser(newData, oldData, u) {
      return isActiveCompanyMember(oldData.companyId) && (
        (
          oldData.status in ['pending', 'returned'] &&
          newData.companyId == oldData.companyId &&
          newData.requesterId == oldData.requesterId &&
          newData.category == oldData.category &&
          newData.requestCode == oldData.requestCode &&
          newData.workflowId == oldData.workflowId &&
          newData.workflowName == oldData.workflowName &&
          newData.createdAt == oldData.createdAt &&
          newData.updatedAt == request.time &&
          newData.steps is list &&
          newData.steps.size() == oldData.steps.size() &&
          (
            isValidRequestDecision(newData, oldData, u) ||
            isValidRequestResubmit(newData, oldData) ||
            (
              oldData.status == 'pending' &&
              newData.status == oldData.status &&
              newData.currentStepIndex == oldData.currentStepIndex &&
              newData.diff(oldData).affectedKeys().hasOnly(['viewerUids', 'steps', 'currentStepSpecificUserId', 'updatedAt']) &&
              newData.viewerUids is list && newData.viewerUids.size() >= 1 && newData.viewerUids.size() <= 50 &&
              isEffectiveAdminInCompany(oldData.companyId, u)
            )
          )
        ) ||
        isOwnerMigration(newData, oldData, u)
      );
    }

    function isValidMaterialExtrasForUser(newData, oldData, u) {
      let keys = newData.diff(oldData).affectedKeys();
      let isAdminHere = isEffectiveAdminInCompany(oldData.companyId, u);
      return isActiveCompanyMember(oldData.companyId) &&
        newData.companyId == oldData.companyId &&
        newData.requesterId == oldData.requesterId &&
        newData.category == oldData.category &&
        newData.requestCode == oldData.requestCode &&
        newData.createdAt == oldData.createdAt &&
        newData.updatedAt == request.time &&
        (
          (
            oldData.status in ['pending', 'approved'] &&
            isActivePurchaseRepData(u, oldData.companyId) &&
            keys.hasOnly(['quotations', 'updatedAt']) &&
            newData.quotations is list && newData.quotations.size() <= 5
          ) ||
          (
            oldData.status in ['pending', 'approved'] &&
            isAdminHere &&
            keys.hasOnly(['isSingleSource', 'singleSourceReason', 'singleSourceByUid', 'singleSourceByName', 'singleSourceAt', 'updatedAt']) &&
            newData.isSingleSource is bool &&
            (!('singleSourceReason' in newData) || (newData.singleSourceReason is string && newData.singleSourceReason.size() <= 500))
          ) ||
          (
            oldData.status == 'approved' &&
            (isAdminHere || isActivePurchaseRepData(u, oldData.companyId)) &&
            keys.hasOnly(['invoice', 'updatedAt']) &&
            newData.invoice is map
          )
        );
    }

    function isValidNotificationCreate(data) {
      return data.keys().hasAll([
          'companyId', 'recipientUid', 'senderUid', 'senderName', 'type',
          'title', 'message', 'requestId', 'requestCode', 'requestCategory',
          'link', 'read', 'createdAt'
        ]) &&
        data.keys().hasOnly([
          'companyId', 'recipientUid', 'senderUid', 'senderName', 'type',
          'title', 'message', 'requestId', 'requestCode', 'requestCategory',
          'link', 'read', 'createdAt', 'readAt'
        ]) &&
        isValidCompanyId(data.companyId) &&
        isValidId(data.recipientUid) &&
        data.senderUid == request.auth.uid &&
        data.senderName is string && data.senderName.size() >= 1 && data.senderName.size() <= 150 &&
        data.type in ['approval_needed', 'step_approved', 'request_returned', 'request_approved', 'request_rejected', 'request_cancelled', 'account_activation_needed'] &&
        data.title is string && data.title.size() >= 1 && data.title.size() <= 200 &&
        data.message is string && data.message.size() >= 1 && data.message.size() <= 500 &&
        isValidId(data.requestId) &&
        data.requestCode is string && data.requestCode.size() >= 3 && data.requestCode.size() <= 32 &&
        data.requestCategory in ['employee', 'material'] &&
        data.link is string && data.link.size() >= 1 && data.link.size() <= 300 && data.link.matches('^/(requests\\\\?.*|admin/users(\\\\?.*)?)$') &&
        data.read == false &&
        data.createdAt == request.time;
    }

    function isValidPushSubscription(data) {
      return data.keys().hasAll(['userId', 'companyId', 'endpoint', 'p256dh', 'auth', 'enabled', 'createdAt', 'updatedAt']) &&
        data.keys().hasOnly(['userId', 'companyId', 'endpoint', 'p256dh', 'auth', 'userAgent', 'enabled', 'createdAt', 'updatedAt']) &&
        isValidId(data.userId) &&
        isValidCompanyId(data.companyId) &&
        data.endpoint is string && data.endpoint.size() >= 10 && data.endpoint.size() <= 1000 && data.endpoint.matches('^https://.*$') &&
        data.p256dh is string && data.p256dh.size() >= 10 && data.p256dh.size() <= 300 &&
        data.auth is string && data.auth.size() >= 8 && data.auth.size() <= 200 &&
        (!('userAgent' in data) || (data.userAgent is string && data.userAgent.size() <= 300)) &&
        data.enabled is bool;
    }

    function isValidSequenceCreate(data) {
      return data.keys().hasAll(['companyId', 'category', 'lastNumber', 'updatedAt']) &&
        data.keys().hasOnly(['companyId', 'category', 'lastNumber', 'updatedAt']) &&
        isValidCompanyId(data.companyId) &&
        data.category in ['employee', 'material'] &&
        data.lastNumber is int && data.lastNumber == 1 &&
        data.updatedAt == request.time;
    }

    function isValidSequenceUpdate(newData, oldData) {
      return newData.companyId == oldData.companyId &&
        newData.category == oldData.category &&
        newData.lastNumber is int &&
        newData.lastNumber == oldData.lastNumber + 1 &&
        newData.diff(oldData).affectedKeys().hasOnly(['lastNumber', 'updatedAt']) &&
        newData.updatedAt == request.time;
    }

    function isValidSelfUserUpdate(newData, oldData) {
      let keys = newData.diff(oldData).affectedKeys();
      return isActiveData(oldData) &&
        !keys.hasAny([
          'role', 'workflowRoles', 'disabled', 'activationStatus',
          'managerId', 'managerName', 'email', 'isKiosk'
        ]) &&
        !keys.hasAny(sensitiveUserFields()) &&
        (
          !keys.hasAny(['companyId', 'allowedCompanies', 'lastLinkedCompanyId']) ||
          (
            oldData.role == 'admin' &&
            isValidCompanyId(newData.companyId) &&
            exists(/databases/$(database)/documents/companies/$(newData.companyId)) &&
            (
              newData.companyId == oldData.companyId ||
              ('allowedCompanies' in oldData && newData.companyId in oldData.allowedCompanies) ||
              ownsCompany(newData.companyId)
            ) &&
            (
              !keys.hasAny(['allowedCompanies', 'lastLinkedCompanyId']) ||
              (
                newData.allowedCompanies is list &&
                newData.allowedCompanies.size() <= 50 &&
                (
                  (
                    !keys.hasAny(['lastLinkedCompanyId']) &&
                    newData.allowedCompanies.hasOnly(
                      ('allowedCompanies' in oldData ? oldData.allowedCompanies : []).concat([oldData.companyId])
                    )
                  ) ||
                  (
                    'lastLinkedCompanyId' in newData &&
                    isValidCompanyId(newData.lastLinkedCompanyId) &&
                    ownsCompany(newData.lastLinkedCompanyId) &&
                    newData.allowedCompanies.hasOnly(
                      ('allowedCompanies' in oldData ? oldData.allowedCompanies : []).concat([oldData.companyId, newData.lastLinkedCompanyId])
                    )
                  )
                )
              )
            )
          )
        );
    }

    // --- Collections ---

    // USERS — strictly isolated by companyId; prevents self-escalation & cross-company PII reads
    match /users/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        request.auth.uid == id ||
        isActiveCompanyMember(resource.data.companyId) ||
        (
          callerExists() &&
          isPendingData(callerData()) &&
          hasSameCompany(callerData(), resource.data.companyId) &&
          resource.data.role == 'admin'
        )
      );

      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        isActiveCompanyMember(resource.data.companyId) ||
        (
          callerExists() &&
          isPendingData(callerData()) &&
          hasSameCompany(callerData(), resource.data.companyId) &&
          resource.data.role == 'admin'
        )
      );

      allow create: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          !request.resource.data.keys().hasAny(sensitiveUserFields()) &&
          (
            (
              request.auth.uid == id &&
              isOwnAuthEmail(request.resource.data.email) &&
              isValidCompanyId(request.resource.data.companyId) &&
              exists(/databases/$(database)/documents/companies/$(request.resource.data.companyId)) &&
              (!('allowedCompanies' in request.resource.data) || request.resource.data.allowedCompanies.size() == 0) &&
              !('managerId' in request.resource.data) &&
              !('managerName' in request.resource.data) &&
              !('isKiosk' in request.resource.data) &&
              (
                (
                  request.resource.data.role == 'employee' &&
                  request.resource.data.disabled == true &&
                  request.resource.data.activationStatus == 'pending' &&
                  (!('workflowRoles' in request.resource.data) || request.resource.data.workflowRoles.size() == 0)
                ) ||
                (
                  request.resource.data.role == 'admin' &&
                  ownsCompany(request.resource.data.companyId) &&
                  (!('disabled' in request.resource.data) || request.resource.data.disabled == false) &&
                  (!('activationStatus' in request.resource.data) || request.resource.data.activationStatus == 'active')
                )
              )
            ) ||
            (
              isCompanyAdmin(request.resource.data.companyId) &&
              request.resource.data.role in ['employee', 'admin'] &&
              !('allowedCompanies' in request.resource.data) &&
              request.resource.data.email is string && request.resource.data.email.size() >= 3 && request.resource.data.email.size() <= 200 &&
              request.resource.data.name is string && request.resource.data.name.size() >= 1 && request.resource.data.name.size() <= 150 &&
              (
                !isActiveData(request.resource.data) ||
                isInternalCompany(request.resource.data.companyId)
              )
            )
          )
        )
      );

      allow update: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (request.auth.uid == id && isValidSelfUserUpdate(request.resource.data, resource.data)) ||
        (
          isCompanyAdmin(resource.data.companyId) &&
          !request.resource.data.diff(resource.data).affectedKeys().hasAny(['allowedCompanies', 'lastLinkedCompanyId']) &&
          !request.resource.data.diff(resource.data).addedKeys().hasAny(sensitiveUserFields()) &&
          !request.resource.data.diff(resource.data).changedKeys().hasAny(sensitiveUserFields()) &&
          request.resource.data.role in ['employee', 'admin'] &&
          (
            isActiveData(resource.data) ||
            !isActiveData(request.resource.data) ||
            isInternalCompany(resource.data.companyId)
          ) &&
          (
            // A tablet uses no place in the plan. To become a person it is suspended first, so the server checks for a free place
            !isTabletData(resource.data) ||
            isTabletData(request.resource.data) ||
            !isActiveData(request.resource.data) ||
            isInternalCompany(resource.data.companyId)
          ) &&
          (
            request.resource.data.companyId == resource.data.companyId ||
            (ownsCompany(resource.data.companyId) && ownsCompany(request.resource.data.companyId))
          )
        )
      );

      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // EMPLOYEE PRIVATE — sensitive payroll, salary, IBAN, Iqama, banking & personal HR fields.
    // Readable ONLY by the employee themselves, active company admins of that companyId, or Super Admin.
    // Colleagues CANNOT read or list this collection.
    match /employee_private/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource == null && request.auth.uid == id) ||
        (
          resource != null && (
            (request.auth.uid == id && callerExists() && hasSameCompany(callerData(), resource.data.companyId)) ||
            isCompanyAdmin(resource.data.companyId)
          )
        )
      );

      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        isCompanyAdmin(resource.data.companyId)
      );

      allow create: if isValidId(id) && isAuthenticated() &&
        isValidEmployeePrivateDoc(request.resource.data, id) && (
          isSuperAdmin() ||
          (
            isCompanyAdmin(request.resource.data.companyId) &&
            targetUserBelongsToCompany(id, request.resource.data.companyId)
          ) ||
          (
            request.auth.uid == id &&
            ownsCompany(request.resource.data.companyId)
          ) ||
          (
            request.auth.uid == id &&
            callerExists() &&
            hasSameCompany(callerData(), request.resource.data.companyId) && (
              (
                isPendingData(callerData()) &&
                request.resource.data.keys().hasOnly([
                  'userId', 'companyId', 'grossSalary', 'basicSalary',
                  'housingAllowance', 'otherAllowances', 'fixedDeductions',
                  'standardHours', 'disableOvertime', 'disableDeductions',
                  'isOnLeave', 'updatedAt'
                ]) &&
                (!('grossSalary' in request.resource.data) || request.resource.data.grossSalary == 0) &&
                (!('basicSalary' in request.resource.data) || request.resource.data.basicSalary == 0) &&
                (!('housingAllowance' in request.resource.data) || request.resource.data.housingAllowance == 0) &&
                (!('otherAllowances' in request.resource.data) || request.resource.data.otherAllowances == 0) &&
                (!('fixedDeductions' in request.resource.data) || request.resource.data.fixedDeductions == 0)
              ) ||
              (
                isActiveData(callerData()) &&
                request.resource.data.keys().hasOnly(['userId', 'companyId'].concat(selfEditablePrivateFields()))
              )
            )
          )
        );

      allow update: if isValidId(id) && isAuthenticated() &&
        isValidEmployeePrivateDoc(request.resource.data, id) && (
          isSuperAdmin() ||
          (
            isCompanyAdmin(resource.data.companyId) &&
            request.resource.data.userId == resource.data.userId &&
            (
              (
                request.resource.data.companyId == resource.data.companyId &&
                targetUserBelongsToCompany(id, resource.data.companyId)
              ) ||
              (
                ownsCompany(resource.data.companyId) &&
                ownsCompany(request.resource.data.companyId) &&
                targetUserBelongsToCompany(id, request.resource.data.companyId)
              )
            )
          ) ||
          (
            request.auth.uid == id &&
            callerExists() &&
            isActiveMemberData(callerData(), resource.data.companyId) &&
            request.resource.data.userId == resource.data.userId &&
            request.resource.data.companyId == resource.data.companyId &&
            request.resource.data.diff(resource.data).affectedKeys().hasOnly(selfEditablePrivateFields())
          )
        );

      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // Companies that keep the original attendance rules. Same list as utils/companyAccess.ts
    function keepsOriginalRules(cid) {
      return cid == 'ABSAR';
    }

    // --- Clock-in location (checked here, not only on the phone) ---
    // 15 m on top of the radius allows for normal GPS drift, the same as in the app.
    function isInsideFence(loc, fence) {
      return loc is map &&
        loc.lat is number && loc.lng is number &&
        latlng.value(loc.lat, loc.lng).distance(latlng.value(fence.lat, fence.lng)) <= fence.radius + 15;
    }

    function isFenceOn(project) {
      return 'geofence' in project && project.geofence is map &&
        'enabled' in project.geofence && project.geofence.enabled == true;
    }

    function projectData(pid) {
      return get(/databases/$(database)/documents/projects/$(pid)).data;
    }

    function hasProject(data) {
      return 'projectId' in data && data.projectId is string && data.projectId.size() > 0;
    }

    function isWorkplaceRequired(cid) {
      return exists(/databases/$(database)/documents/workplace_settings/$(cid)) &&
        get(/databases/$(database)/documents/workplace_settings/$(cid)).data.get('requireWorkplace', true) == true;
    }

    function isClockInPlaceAllowed(data) {
      return keepsOriginalRules(data.companyId) || (hasProject(data)
        ? (
            projectData(data.projectId).companyId == data.companyId &&
            (request.auth.uid in projectData(data.projectId).assignedUserIds || isCompanyAdmin(data.companyId)) &&
            (!isFenceOn(projectData(data.projectId)) || isInsideFence(data.get('location', null), projectData(data.projectId).geofence))
          )
        : !isWorkplaceRequired(data.companyId));
    }

    // Clocking out away from the site is allowed, but it can never hide from review.
    function isClockOutPlaceHonest(data) {
      return keepsOriginalRules(data.companyId) ||
        !hasProject(data) ||
        !(data.get('checkOutLocation', null) is map) ||
        data.get('needsReview', false) == true ||
        !exists(/databases/$(database)/documents/projects/$(data.projectId)) ||
        !isFenceOn(projectData(data.projectId)) ||
        isInsideFence(data.checkOutLocation, projectData(data.projectId).geofence);
    }

    function userData(uid) {
      return get(/databases/$(database)/documents/users/$(uid)).data;
    }

    // Direct manager of this person, in the same company
    function isManagerOf(uid, cid) {
      return !keepsOriginalRules(cid) &&
        uid != request.auth.uid &&
        exists(/databases/$(database)/documents/users/$(uid)) &&
        userData(uid).get('managerId', '') == request.auth.uid &&
        hasSameCompany(userData(uid), cid);
    }

    // The shared tablet signs in with its own account, which an admin has marked
    function isKioskOf(cid) {
      return callerExists() &&
        !keepsOriginalRules(cid) &&
        callerData().get('isKiosk', false) == true &&
        isActiveMemberData(callerData(), cid);
    }

    // The tablet acts for someone only with that person's PIN, sent in the same save
    function hasFreshPunch(punchId, uid, cid) {
      return existsAfter(/databases/$(database)/documents/kiosk_punches/$(punchId)) &&
        getAfter(/databases/$(database)/documents/kiosk_punches/$(punchId)).data.userId == uid &&
        getAfter(/databases/$(database)/documents/kiosk_punches/$(punchId)).data.companyId == cid &&
        getAfter(/databases/$(database)/documents/kiosk_punches/$(punchId)).data.createdAt == request.time;
    }

    // The clock-in day as the phone sees it. Any time zone is within a day of the server's.
    function isDayNearNow(day) {
      return day is string && day.matches('^[0-9]{4}-[0-9]{2}-[0-9]{2}$') &&
        timestamp.date(int(day[0:4]), int(day[5:7]), int(day[8:10])) <= request.time + duration.value(14, 'h') &&
        timestamp.date(int(day[0:4]), int(day[5:7]), int(day[8:10])) >= request.time - duration.value(36, 'h');
    }

    // ATTENDANCE — strictly isolated by companyId; employees check in/out only for themselves
    match /attendance/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          isActiveCompanyMember(resource.data.companyId) &&
          (
            resource.data.userId == request.auth.uid ||
            isCompanyAdmin(resource.data.companyId) ||
            isManagerOf(resource.data.userId, resource.data.companyId) ||
            (resource.data.checkOut == null && isKioskOf(resource.data.companyId))
          )
        )
      );

      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        (
          isActiveCompanyMember(resource.data.companyId) &&
          (
            resource.data.userId == request.auth.uid ||
            isCompanyAdmin(resource.data.companyId) ||
            (resource.data.checkOut == null && isKioskOf(resource.data.companyId)) ||
            isManagerOf(resource.data.userId, resource.data.companyId)
          )
        )
      );

      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isActiveCompanyMember(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        request.resource.data.userId == request.auth.uid &&
        request.resource.data.checkIn == request.time &&
        request.resource.data.checkOut == null &&
        request.resource.data.keys().hasAll(['userId', 'companyId', 'checkIn', 'checkOut']) &&
        request.resource.data.keys().hasOnly(['userId', 'userName', 'companyId', 'checkIn', 'checkOut', 'day', 'projectId', 'location', 'needsReview']) &&
        (!('day' in request.resource.data) || isDayNearNow(request.resource.data.day)) &&
        (!('userName' in request.resource.data) || (request.resource.data.userName is string && request.resource.data.userName.size() <= 150)) &&
        (!('projectId' in request.resource.data) || request.resource.data.projectId == null || (request.resource.data.projectId is string && request.resource.data.projectId.size() <= 128)) &&
        (!('needsReview' in request.resource.data) || request.resource.data.needsReview == false) &&
        (!('location' in request.resource.data) || request.resource.data.location == null || request.resource.data.location is map) &&
        isClockInPlaceAllowed(request.resource.data);

      // Shared tablet: clock in
      allow create: if isValidId(id) &&
        isKioskOf(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        request.resource.data.keys().hasOnly(['userId', 'userName', 'companyId', 'checkIn', 'checkOut', 'day', 'projectId', 'location', 'needsReview']) &&
        request.resource.data.userId is string &&
        request.resource.data.checkIn == request.time &&
        request.resource.data.checkOut == null &&
        request.resource.data.needsReview == false &&
        request.resource.data.location == null &&
        isDayNearNow(request.resource.data.day) &&
        hasProject(request.resource.data) &&
        projectData(request.resource.data.projectId).companyId == request.resource.data.companyId &&
        hasFreshPunch(id + '_in', request.resource.data.userId, request.resource.data.companyId);

      // Admin adds a missing day while approving that person's own request for it
      allow create: if isValidId(id) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        id == 'fix_' + request.resource.data.correctionId &&
        request.resource.data.keys().hasOnly(['userId', 'userName', 'companyId', 'checkIn', 'checkOut', 'day', 'duration', 'projectId', 'location', 'needsReview', 'autoClosed', 'correctionId']) &&
        request.resource.data.checkIn is timestamp &&
        request.resource.data.checkOut is timestamp &&
        request.resource.data.checkOut > request.resource.data.checkIn &&
        getAfter(/databases/$(database)/documents/attendance_corrections/$(request.resource.data.correctionId)).data.userId == request.resource.data.userId &&
        getAfter(/databases/$(database)/documents/attendance_corrections/$(request.resource.data.correctionId)).data.companyId == request.resource.data.companyId &&
        getAfter(/databases/$(database)/documents/attendance_corrections/$(request.resource.data.correctionId)).data.status == 'approved';

      // Shared tablet: clock out
      allow update: if isValidId(id) &&
        resource.data.checkOut == null &&
        isKioskOf(resource.data.companyId) &&
        request.resource.data.diff(resource.data).affectedKeys().hasOnly(['checkOut', 'duration', 'needsReview', 'autoClosed']) &&
        request.resource.data.checkOut == request.time &&
        request.resource.data.duration is number && request.resource.data.duration >= 0 && request.resource.data.duration <= 10080 &&
        request.resource.data.needsReview is bool &&
        request.resource.data.autoClosed == false &&
        hasFreshPunch(id + '_out', resource.data.userId, resource.data.companyId);

      allow update: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          isActiveCompanyMember(resource.data.companyId) &&
          (
            (
              resource.data.userId == request.auth.uid &&
              resource.data.checkOut == null &&
              request.resource.data.userId == resource.data.userId &&
              request.resource.data.companyId == resource.data.companyId &&
              request.resource.data.checkIn == resource.data.checkIn &&
              request.resource.data.diff(resource.data).affectedKeys().hasOnly(['checkOut', 'checkOutLocation', 'duration', 'needsReview', 'autoClosed']) &&
              (!('checkOutLocation' in request.resource.data) || request.resource.data.checkOutLocation == null || request.resource.data.checkOutLocation is map) &&
              (!('duration' in request.resource.data) || (request.resource.data.duration is number && request.resource.data.duration >= 0 && request.resource.data.duration <= 10080)) &&
              (!('needsReview' in request.resource.data) || request.resource.data.needsReview is bool) &&
              (!('autoClosed' in request.resource.data) || request.resource.data.autoClosed is bool) &&
              (
                (
                  request.resource.data.checkOut == request.time &&
                  (!('autoClosed' in request.resource.data) || request.resource.data.autoClosed == false) &&
                  isClockOutPlaceHonest(request.resource.data)
                ) ||
                (
                  request.resource.data.autoClosed == true &&
                  request.resource.data.needsReview == true &&
                  request.resource.data.checkOut is timestamp &&
                  request.resource.data.checkOut > resource.data.checkIn &&
                  request.resource.data.checkOut <= request.time
                )
              )
            ) ||
            (
              isCompanyAdmin(resource.data.companyId) &&
              (
                (
                  request.resource.data.userId == resource.data.userId &&
                  request.resource.data.companyId == resource.data.companyId &&
                  request.resource.data.diff(resource.data).affectedKeys().hasOnly(['checkIn', 'checkOut', 'day', 'duration', 'needsReview', 'autoClosed', 'checkOutLocation']) &&
                  (!('duration' in request.resource.data) || (request.resource.data.duration is number && request.resource.data.duration >= 0))
                ) ||
                (callerExists() && isOwnerMigration(request.resource.data, resource.data, callerData()))
              )
            )
          )
        )
      );

      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // PROJECTS — strictly isolated by companyId
    match /projects/{id} {
      allow get: if isValidId(id) && isActiveCompanyMember(resource.data.companyId);
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidProjectDoc(request.resource.data) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId);
      allow update: if isValidId(id) &&
        isValidProjectDoc(request.resource.data) &&
        isCompanyAdmin(resource.data.companyId) &&
        (
          request.resource.data.companyId == resource.data.companyId ||
          (ownsCompany(resource.data.companyId) && ownsCompany(request.resource.data.companyId)) ||
          isSuperAdmin()
        );
      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // SHIFTS — strictly isolated by companyId
    match /shifts/{id} {
      allow get: if isValidId(id) && isActiveCompanyMember(resource.data.companyId);
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId);
      allow update: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(resource.data.companyId) &&
        (
          request.resource.data.companyId == resource.data.companyId ||
          (ownsCompany(resource.data.companyId) && ownsCompany(request.resource.data.companyId)) ||
          isSuperAdmin()
        );
      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // --- Workplace features: rota, shared tablet, checklists, attendance fixes, payslips ---
    function isShortText(v, max) {
      return v is string && v.size() <= max;
    }

    function isClockTime(v) {
      return v is string && v.matches('^[0-2][0-9]:[0-5][0-9]$');
    }

    // WORKPLACE SETTINGS — one per company; members read, admins write
    match /workplace_settings/{cid} {
      allow get: if isValidCompanyId(cid) && isActiveCompanyMember(cid);
      allow create, update: if isValidCompanyId(cid) &&
        isCompanyAdmin(cid) &&
        request.resource.data.companyId == cid &&
        request.resource.data.keys().hasOnly(['companyId', 'requireWorkplace', 'annualLeaveDays', 'summaryHour', 'summaryTo', 'timezone', 'updatedAt']) &&
        request.resource.data.get('requireWorkplace', true) is bool &&
        request.resource.data.get('annualLeaveDays', 21) is number &&
        request.resource.data.get('annualLeaveDays', 21) >= 0 && request.resource.data.get('annualLeaveDays', 21) <= 365 &&
        request.resource.data.get('summaryHour', 9) is int &&
        request.resource.data.get('summaryHour', 9) >= 0 && request.resource.data.get('summaryHour', 9) <= 23 &&
        request.resource.data.get('summaryTo', {}) is map &&
        isShortText(request.resource.data.get('timezone', ''), 64);
    }

    // ROTA — admins plan; staff see published shifts, take open ones, and offer their own
    function isValidRotaShift(data) {
      return data.keys().hasAll(['companyId', 'week', 'day', 'startTime', 'endTime', 'userId', 'status', 'offered']) &&
        data.keys().hasOnly(['companyId', 'week', 'day', 'startTime', 'endTime', 'userId', 'userName', 'projectId', 'projectName', 'note', 'status', 'offered', 'takenFrom', 'updatedAt']) &&
        isValidCompanyId(data.companyId) &&
        data.week is string && data.week.size() == 10 &&
        data.day is string && data.day.matches('^[0-9]{4}-[0-9]{2}-[0-9]{2}$') &&
        isClockTime(data.startTime) && isClockTime(data.endTime) &&
        (data.userId == null || isShortText(data.userId, 128)) &&
        data.status in ['draft', 'published'] &&
        data.offered is bool &&
        isShortText(data.get('note', ''), 200);
    }

    match /rota_shifts/{id} {
      allow get, list: if isActiveCompanyMember(resource.data.companyId) &&
        (resource.data.status == 'published' || isCompanyAdmin(resource.data.companyId));
      allow create: if isValidId(id) &&
        isValidRotaShift(request.resource.data) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId);
      allow update: if isValidId(id) &&
        isValidRotaShift(request.resource.data) &&
        request.resource.data.companyId == resource.data.companyId &&
        isCompanyAdmin(resource.data.companyId);
      // Offer my shift to colleagues, or take the offer back
      allow update: if resource.data.status == 'published' &&
        resource.data.userId == request.auth.uid &&
        isActiveCompanyMember(resource.data.companyId) &&
        request.resource.data.diff(resource.data).affectedKeys().hasOnly(['offered', 'updatedAt']) &&
        request.resource.data.offered is bool;
      // Take a shift that is open or on offer
      allow update: if resource.data.status == 'published' &&
        (resource.data.userId == null || resource.data.offered == true) &&
        resource.data.userId != request.auth.uid &&
        isActiveCompanyMember(resource.data.companyId) &&
        isCompanySubAllowed(resource.data.companyId) &&
        !isKioskOf(resource.data.companyId) &&
        request.resource.data.diff(resource.data).affectedKeys().hasOnly(['userId', 'userName', 'offered', 'takenFrom', 'updatedAt']) &&
        request.resource.data.userId == request.auth.uid &&
        isShortText(request.resource.data.userName, 150) &&
        request.resource.data.offered == false &&
        request.resource.data.takenFrom == resource.data.get('userName', null) &&
        timestamp.date(int(resource.data.day[0:4]), int(resource.data.day[5:7]), int(resource.data.day[8:10])) >= request.time - duration.value(36, 'h');
      allow delete: if isCompanyAdmin(resource.data.companyId);
    }

    // PINS for the shared tablet — only a scrambled form is stored; colleagues and the tablet cannot read it
    match /employee_pins/{id} {
      allow get: if isAuthenticated() && (
        (resource == null && id.matches('^.*_' + request.auth.uid + '$')) ||
        (resource != null && isActiveCompanyMember(resource.data.companyId) &&
          (resource.data.userId == request.auth.uid || isCompanyAdmin(resource.data.companyId)))
      );
      allow list: if isCompanyAdmin(resource.data.companyId);
      allow create, update: if isValidId(id) &&
        request.resource.data.keys().hasOnly(['companyId', 'userId', 'hash', 'updatedAt']) &&
        id == request.resource.data.companyId + '_' + request.resource.data.userId &&
        request.resource.data.hash is string && request.resource.data.hash.matches('^[a-f0-9]{64}$') &&
        isActiveCompanyMember(request.resource.data.companyId) &&
        (
          (request.resource.data.userId == request.auth.uid && !isKioskOf(request.resource.data.companyId)) ||
          (isCompanyAdmin(request.resource.data.companyId) && targetUserBelongsToCompany(request.resource.data.userId, request.resource.data.companyId))
        );
      allow delete: if isCompanyAdmin(resource.data.companyId);
    }

    // KIOSK PUNCHES — the tablet proves the PIN here; nobody can read them back
    match /kiosk_punches/{id} {
      allow create: if isValidId(id) &&
        request.resource.data.keys().hasOnly(['companyId', 'userId', 'proof', 'createdAt']) &&
        isKioskOf(request.resource.data.companyId) &&
        request.resource.data.createdAt == request.time &&
        isActiveMemberData(userData(request.resource.data.userId), request.resource.data.companyId) &&
        get(/databases/$(database)/documents/employee_pins/$(request.resource.data.companyId + '_' + request.resource.data.userId)).data.hash == request.resource.data.proof;
      allow read, update, delete: if false;
    }

    // ATTENDANCE CORRECTIONS — staff ask, admins decide
    match /attendance_corrections/{id} {
      allow get, list: if isActiveCompanyMember(resource.data.companyId) &&
        (
          resource.data.userId == request.auth.uid ||
          isCompanyAdmin(resource.data.companyId) ||
          isManagerOf(resource.data.userId, resource.data.companyId)
        );
      allow create: if isValidId(id) &&
        isActiveCompanyMember(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        request.resource.data.keys().hasOnly(['companyId', 'userId', 'userName', 'attendanceId', 'projectId', 'day', 'checkIn', 'checkOut', 'reason', 'status', 'createdAt']) &&
        request.resource.data.userId == request.auth.uid &&
        request.resource.data.status == 'pending' &&
        request.resource.data.createdAt == request.time &&
        isShortText(request.resource.data.userName, 150) &&
        request.resource.data.day is string && request.resource.data.day.size() == 10 &&
        request.resource.data.checkIn is timestamp &&
        request.resource.data.checkOut is timestamp &&
        request.resource.data.checkOut > request.resource.data.checkIn &&
        request.resource.data.checkOut <= request.resource.data.checkIn + duration.value(24, 'h') &&
        request.resource.data.checkOut <= request.time &&
        request.resource.data.reason is string &&
        request.resource.data.reason.size() >= 3 && request.resource.data.reason.size() <= 500 &&
        (
          request.resource.data.attendanceId == null ||
          get(/databases/$(database)/documents/attendance/$(request.resource.data.attendanceId)).data.userId == request.auth.uid
        );
      allow update: if resource.data.status == 'pending' &&
        isCompanyAdmin(resource.data.companyId) &&
        request.resource.data.status in ['approved', 'rejected'] &&
        request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'decidedBy', 'decidedAt', 'note']) &&
        isShortText(request.resource.data.get('note', ''), 500);
      allow delete: if isCompanyAdmin(resource.data.companyId) ||
        (resource.data.userId == request.auth.uid && resource.data.status == 'pending');
    }

    // PAYSLIPS — copied from a finalized payroll period by an admin; each person reads only their own
    match /payslips/{id} {
      allow get, list: if isAuthenticated() && isActiveCompanyMember(resource.data.companyId) &&
        (resource.data.userId == request.auth.uid || isCompanyAdmin(resource.data.companyId));
      allow create, update: if isValidId(id) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        request.resource.data.userId is string &&
        request.resource.data.periodKey is string &&
        id == request.resource.data.companyId + '_' + request.resource.data.periodKey + '_' + request.resource.data.userId &&
        isPayrollPeriodFinalized(request.resource.data.companyId, request.resource.data.periodKey);
      allow delete: if isCompanyAdmin(resource.data.companyId);
    }

    // STAFF PAPERS — expiry dates only. Admins keep them; each person sees their own
    function isValidPapers(data) {
      return data.keys().hasOnly(['companyId', 'userId', 'dates', 'updatedAt']) &&
        data.userId is string &&
        data.dates is map &&
        data.dates.keys().hasOnly(['id', 'passport', 'permit', 'contract', 'health', 'licence', 'other']);
    }

    match /staff_papers/{id} {
      allow get, list: if isAuthenticated() && isActiveCompanyMember(resource.data.companyId) &&
        (resource.data.userId == request.auth.uid || isCompanyAdmin(resource.data.companyId));
      allow create, update: if isValidId(id) &&
        isValidPapers(request.resource.data) &&
        id == request.resource.data.companyId + '_' + request.resource.data.userId &&
        isCompanyAdmin(request.resource.data.companyId) &&
        targetUserBelongsToCompany(request.resource.data.userId, request.resource.data.companyId);
      allow delete: if isCompanyAdmin(resource.data.companyId);
    }

    // LETTERS — the company's letterhead, and each letter as it was given out
    function isValidLetterhead(head) {
      return head is map &&
        head.keys().hasOnly(['nameEn', 'nameAr', 'details', 'logo', 'signerName', 'signerTitle']) &&
        isShortText(head.get('nameEn', ''), 160) && isShortText(head.get('nameAr', ''), 160) &&
        isShortText(head.get('details', ''), 400) &&
        isShortText(head.get('signerName', ''), 120) && isShortText(head.get('signerTitle', ''), 120) &&
        isShortText(head.get('logo', ''), 90000) &&
        (head.get('logo', '') == '' || head.logo.matches('^data:image/(png|jpeg);base64,[A-Za-z0-9+/=]+$'));
    }

    match /letterheads/{cid} {
      allow get: if isValidCompanyId(cid) && isCompanyAdmin(cid);
      allow create, update: if isValidCompanyId(cid) && isCompanyAdmin(cid) &&
        request.resource.data.keys().hasOnly(['companyId', 'head', 'updatedAt']) &&
        request.resource.data.companyId == cid &&
        isValidLetterhead(request.resource.data.head);
    }

    match /staff_letters/{id} {
      allow get, list: if isAuthenticated() && isActiveCompanyMember(resource.data.companyId) &&
        (resource.data.userId == request.auth.uid || isCompanyAdmin(resource.data.companyId));
      // Only for an approved letter request, to the person who asked, and never changed afterwards
      allow create: if isValidId(id) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        request.resource.data.requestId is string &&
        id == request.resource.data.companyId + '_' + request.resource.data.requestId &&
        request.resource.data.kind in ['salary', 'employment'] &&
        isValidLetterhead(request.resource.data.head) &&
        letterRequest(request.resource.data.requestId).companyId == request.resource.data.companyId &&
        letterRequest(request.resource.data.requestId).requestType == 'letter_request' &&
        letterRequest(request.resource.data.requestId).status == 'approved' &&
        letterRequest(request.resource.data.requestId).requesterId == request.resource.data.userId;
      allow delete: if isCompanyAdmin(resource.data.companyId);
    }

    function letterRequest(requestId) {
      return get(/databases/$(database)/documents/employee_requests/$(requestId)).data;
    }

    // CHECKLISTS — admins write the list; staff tick today's copy, each under their own name
    match /checklists/{id} {
      allow get, list: if isActiveCompanyMember(resource.data.companyId);
      allow create, update: if isValidId(id) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        (resource == null || resource.data.companyId == request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        request.resource.data.keys().hasOnly(['companyId', 'title', 'kind', 'items', 'projectId', 'projectName', 'updatedAt']) &&
        request.resource.data.title is string && request.resource.data.title.size() >= 1 && request.resource.data.title.size() <= 120 &&
        request.resource.data.kind in ['opening', 'closing', 'other'] &&
        request.resource.data.items is list && request.resource.data.items.size() >= 1 && request.resource.data.items.size() <= 40;
      allow delete: if isCompanyAdmin(resource.data.companyId);
    }

    function isOwnTick(data, before) {
      return data.lastBy == request.auth.uid &&
        isShortText(data.lastItem, 4) &&
        data.done is map &&
        data.done.diff(before).affectedKeys().hasOnly([data.lastItem]) &&
        (!(data.lastItem in data.done) || data.done[data.lastItem].uid == request.auth.uid) &&
        (!(data.lastItem in before) || before[data.lastItem].uid == request.auth.uid);
    }

    match /checklist_runs/{id} {
      allow get: if isAuthenticated() && (resource == null || isActiveCompanyMember(resource.data.companyId));
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        id == request.resource.data.checklistId + '_' + request.resource.data.day &&
        request.resource.data.keys().hasOnly(['companyId', 'checklistId', 'day', 'done', 'lastItem', 'lastBy', 'updatedAt']) &&
        isActiveCompanyMember(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        isDayNearNow(request.resource.data.day) &&
        get(/databases/$(database)/documents/checklists/$(request.resource.data.checklistId)).data.companyId == request.resource.data.companyId &&
        isOwnTick(request.resource.data, {});
      allow update: if isActiveCompanyMember(resource.data.companyId) &&
        request.resource.data.diff(resource.data).affectedKeys().hasOnly(['done', 'lastItem', 'lastBy', 'updatedAt']) &&
        isDayNearNow(resource.data.day) &&
        isOwnTick(request.resource.data, resource.data.done);
      allow delete: if isCompanyAdmin(resource.data.companyId);
    }

    // SETTINGS — strictly isolated by companyId and config_{companyId} doc ID
    match /settings/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource == null && id.size() > 7 && id[0:7] == 'config_' && isActiveCompanyMember(id[7:id.size()])) ||
        (resource != null && isActiveCompanyMember(resource.data.companyId))
      );
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        id == 'config_' + request.resource.data.companyId &&
        isCompanyAdmin(request.resource.data.companyId);
      allow update: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        id == 'config_' + resource.data.companyId &&
        request.resource.data.companyId == resource.data.companyId &&
        isCompanyAdmin(resource.data.companyId);
      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // HOLIDAYS — strictly isolated by companyId
    match /holidays/{id} {
      allow get: if isValidId(id) && isActiveCompanyMember(resource.data.companyId);
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId);
      allow update: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(resource.data.companyId) &&
        (
          request.resource.data.companyId == resource.data.companyId ||
          (ownsCompany(resource.data.companyId) && ownsCompany(request.resource.data.companyId)) ||
          isSuperAdmin()
        );
      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // BROADCASTS — strictly isolated by companyId
    match /broadcasts/{id} {
      allow get: if isValidId(id) && isActiveCompanyMember(resource.data.companyId);
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId);
      allow update: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(resource.data.companyId) &&
        (
          request.resource.data.companyId == resource.data.companyId ||
          (ownsCompany(resource.data.companyId) && ownsCompany(request.resource.data.companyId)) ||
          isSuperAdmin()
        );
      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    function legacyMonthToNum(m) {
      return m == 'January' ? '01' : m == 'February' ? '02' : m == 'March' ? '03' :
             m == 'April' ? '04' : m == 'May' ? '05' : m == 'June' ? '06' :
             m == 'July' ? '07' : m == 'August' ? '08' : m == 'September' ? '09' :
             m == 'October' ? '10' : m == 'November' ? '11' : m == 'December' ? '12' : '';
    }

    function effectiveAdjPeriodKey(data) {
      return ('periodKey' in data && data.periodKey is string && data.periodKey.size() == 7)
        ? data.periodKey
        : (('year' in data && data.year is int && 'month' in data && data.month is string && legacyMonthToNum(data.month) != '')
          ? string(data.year) + '-' + legacyMonthToNum(data.month)
          : '');
    }

    function isPayrollPeriodFinalized(cid, pk) {
      return cid is string && cid.size() > 0 &&
        pk is string && pk.size() > 0 &&
        exists(/databases/$(database)/documents/payroll_periods/$(cid + '_' + pk)) &&
        get(/databases/$(database)/documents/payroll_periods/$(cid + '_' + pk)).data.status == 'finalized';
    }

    // PAYROLL ADJUSTMENTS — strictly company-admin only, isolated by companyId, and locked when period is finalized
    match /payroll_adjustments/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource == null && callerExists() && isActiveData(callerData()) && callerData().role == 'admin') ||
        (resource != null && isCompanyAdmin(resource.data.companyId))
      );
      allow list: if isCompanyAdmin(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        request.resource.data.keys().hasAll(['companyId', 'userId', 'year', 'month']) &&
        effectiveAdjPeriodKey(request.resource.data) != '' &&
        !isPayrollPeriodFinalized(request.resource.data.companyId, effectiveAdjPeriodKey(request.resource.data));
      allow update: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(resource.data.companyId) &&
        !isPayrollPeriodFinalized(resource.data.companyId, effectiveAdjPeriodKey(resource.data)) &&
        !isPayrollPeriodFinalized(request.resource.data.companyId, effectiveAdjPeriodKey(request.resource.data)) &&
        (
          request.resource.data.companyId == resource.data.companyId ||
          (ownsCompany(resource.data.companyId) && ownsCompany(request.resource.data.companyId)) ||
          isSuperAdmin()
        );
      allow delete: if isValidId(id) &&
        isCompanyAdmin(resource.data.companyId) &&
        !isPayrollPeriodFinalized(resource.data.companyId, effectiveAdjPeriodKey(resource.data));
    }

    // PAYROLL POLICIES — strictly company-admin only and isolated by companyId
    match /payroll_policies/{companyId} {
      allow get: if isValidCompanyId(companyId) && isAuthenticated() && (
        isSuperAdmin() || isCompanyAdmin(companyId)
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() || isCompanyAdmin(resource.data.companyId)
      );
      allow create: if isValidCompanyId(companyId) &&
        isCompanyAdmin(companyId) &&
        request.resource.data.companyId == companyId &&
        request.resource.data.keys().hasAll(['companyId', 'version', 'effectiveFrom', 'cycleType', 'timezone', 'currency']);
      allow update: if isValidCompanyId(companyId) &&
        isCompanyAdmin(companyId) &&
        request.resource.data.companyId == resource.data.companyId &&
        request.resource.data.companyId == companyId;
      allow delete: if false;
    }

    // PAYROLL POLICY VERSIONS — immutable company-admin version history
    match /payroll_policy_versions/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() || (resource != null && isCompanyAdmin(resource.data.companyId))
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() || isCompanyAdmin(resource.data.companyId)
      );
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        request.resource.data.changedByUid == request.auth.uid &&
        request.resource.data.keys().hasAll(['companyId', 'version', 'effectiveFrom', 'policy', 'changedByUid', 'changedByName', 'createdAt']);
      allow update, delete: if false;
    }

    // PAYROLL PERIOD SNAPSHOTS — read-only to company admins; writes exclusively via trusted server Admin SDK
    match /payroll_periods/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource == null && callerExists() && isActiveData(callerData()) && callerData().role == 'admin') ||
        (resource != null && isCompanyAdmin(resource.data.companyId))
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() || isCompanyAdmin(resource.data.companyId)
      );
      allow create, update, delete: if false;
    }

    // PAYROLL AUDIT LOGS — immutable company-admin audit trail (period_finalized/reopened are server-only)
    match /payroll_audit_logs/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() || (resource != null && isCompanyAdmin(resource.data.companyId))
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() || isCompanyAdmin(resource.data.companyId)
      );
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        request.resource.data.actorUid == request.auth.uid &&
        request.resource.data.action in ['policy_changed', 'adjustment_saved'] &&
        request.resource.data.keys().hasAll(['companyId', 'action', 'actorUid', 'actorName', 'summary', 'details', 'createdAt']);
      allow update, delete: if false;
    }

    // COMPANIES — single-doc get allowed for pre-auth login/signup verification; bulk list blocked
    match /companies/{id} {
      allow get: if isValidId(id);
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        resource.data.ownerId == request.auth.uid ||
        (callerExists() && hasSameCompany(callerData(), id)) ||
        hasActiveMembership(id)
      );

      // Commercial company creation is restricted exclusively to server-side Admin SDK
      // after verified PayPal payment (or Super Admin for platform ops).
      allow create: if isValidId(id) && isSuperAdmin();

      allow update: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          isCompanyAdmin(id) &&
          !request.resource.data.diff(resource.data).affectedKeys().hasAny([
            'ownerId', 'subscriptionStatus', 'planId', 'billingInterval',
            'maxActiveUsers', 'isInternal', 'isFree'
          ])
        ) ||
        (
          callerExists() &&
          hasSameCompany(callerData(), id) &&
          isPendingData(callerData()) &&
          request.resource.data.diff(resource.data).affectedKeys().hasOnly(['employeeCount', 'updatedAt']) &&
          request.resource.data.employeeCount is int &&
          request.resource.data.employeeCount >= 0 &&
          (
            !('employeeCount' in resource.data) ||
            request.resource.data.employeeCount == resource.data.employeeCount + 1
          )
        )
      );

      allow delete: if isValidId(id) && (
        isSuperAdmin() ||
        (isCompanyAdmin(id) && resource.data.ownerId == request.auth.uid)
      );
    }

    // APPROVAL WORKFLOWS — strictly isolated by companyId
    match /approval_workflows/{id} {
      allow get: if isValidId(id) && isActiveCompanyMember(resource.data.companyId);
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidWorkflowDoc(request.resource.data) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        request.resource.data.createdAt == request.time &&
        request.resource.data.updatedAt == request.time;
      allow update: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          isCompanyAdmin(resource.data.companyId) &&
          (
            (
              isValidWorkflowDoc(request.resource.data) &&
              request.resource.data.companyId == resource.data.companyId &&
              request.resource.data.createdAt == resource.data.createdAt &&
              request.resource.data.updatedAt == request.time
            ) ||
            (callerExists() && isOwnerMigration(request.resource.data, resource.data, callerData()))
          )
        )
      );
      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // EMPLOYEE REQUESTS — strictly isolated by companyId + authorized participant access
    match /employee_requests/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          isActiveCompanyMember(resource.data.companyId) &&
          (
            resource.data.requesterId == request.auth.uid ||
            request.auth.uid in resource.data.viewerUids ||
            isCompanyAdmin(resource.data.companyId) ||
            (
              resource.data.requestType == 'leave' &&
              resource.data.status == 'approved' &&
              isManagerOf(resource.data.requesterId, resource.data.companyId)
            )
          )
        )
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        (
          isActiveCompanyMember(resource.data.companyId) &&
          (
            resource.data.requesterId == request.auth.uid ||
            request.auth.uid in resource.data.viewerUids ||
            isCompanyAdmin(resource.data.companyId) ||
            (
              resource.data.requestType == 'leave' &&
              resource.data.status == 'approved' &&
              isManagerOf(resource.data.requesterId, resource.data.companyId)
            )
          )
        )
      );

      allow create: if isValidId(id) &&
        isActiveCompanyMember(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        isValidBaseRequestCreate(request.resource.data, 'employee') &&
        isValidEmployeeType(request.resource.data.requestType) &&
        isValidLeaveDatesIfLeave(request.resource.data) &&
        request.resource.data.keys().hasOnly([
          'requestCode', 'companyId', 'category', 'requestType',
          'requesterId', 'requesterName', 'requesterEmployeeId', 'requesterDepartment',
          'workflowId', 'workflowName', 'title', 'description', 'priority',
          'projectId', 'projectName', 'status', 'currentStepIndex', 'currentStepTitle',
          'currentStepRole', 'currentStepSpecificUserId', 'currentStepAllowAdminOverride',
          'steps', 'viewerUids', 'startDate', 'endDate', 'amount', 'currency',
          'leaveCategory', 'attachmentUrl', 'requestDate', 'createdAt', 'updatedAt'
        ]);

      allow update: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (callerExists() && isValidRequestUpdateForUser(request.resource.data, resource.data, callerData()))
      );

      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // MATERIAL REQUESTS — strictly isolated by companyId + participant/procurement access
    match /material_requests/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          isActiveCompanyMember(resource.data.companyId) &&
          (
            resource.data.requesterId == request.auth.uid ||
            request.auth.uid in resource.data.viewerUids ||
            isCompanyAdmin(resource.data.companyId) ||
            (callerExists() && isActivePurchaseRepData(callerData(), resource.data.companyId))
          )
        )
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        (
          isActiveCompanyMember(resource.data.companyId) &&
          (
            resource.data.requesterId == request.auth.uid ||
            request.auth.uid in resource.data.viewerUids ||
            isCompanyAdmin(resource.data.companyId) ||
            (callerExists() && isActivePurchaseRepData(callerData(), resource.data.companyId))
          )
        )
      );

      allow create: if isValidId(id) &&
        isActiveCompanyMember(request.resource.data.companyId) &&
        isCompanySubAllowed(request.resource.data.companyId) &&
        isValidBaseRequestCreate(request.resource.data, 'material') &&
        request.resource.data.requestType in [
          'site_consumables', 'tools_equipment', 'ppe_safety',
          'it_assets', 'spare_parts', 'office_supplies', 'general'
        ] &&
        request.resource.data.items is list &&
        request.resource.data.items.size() >= 1 &&
        request.resource.data.items.size() <= 50 &&
        request.resource.data.totalEstimatedCost is number &&
        request.resource.data.totalEstimatedCost >= 0 &&
        (!('attachments' in request.resource.data) || (
          request.resource.data.attachments is list &&
          request.resource.data.attachments.size() <= 3
        )) &&
        request.resource.data.keys().hasOnly([
          'requestCode', 'companyId', 'category', 'requestType',
          'requesterId', 'requesterName', 'requesterEmployeeId', 'requesterDepartment',
          'workflowId', 'workflowName', 'title', 'description', 'priority',
          'projectId', 'projectName', 'neededByDate', 'deliveryLocation',
          'items', 'totalEstimatedCost', 'currency', 'attachments',
          'status', 'currentStepIndex', 'currentStepTitle', 'currentStepRole',
          'currentStepSpecificUserId', 'currentStepAllowAdminOverride',
          'steps', 'viewerUids', 'requestDate', 'createdAt', 'updatedAt'
        ]);

      allow update: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (
          callerExists() && (
            isValidRequestUpdateForUser(request.resource.data, resource.data, callerData()) ||
            isValidMaterialExtrasForUser(request.resource.data, resource.data, callerData())
          )
        )
      );

      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // NOTIFICATIONS — strictly isolated to same-company recipients; prevents cross-company spam
    match /notifications/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource.data.recipientUid == request.auth.uid && isActiveCompanyMember(resource.data.companyId))
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        (resource.data.recipientUid == request.auth.uid && isActiveCompanyMember(resource.data.companyId))
      );
      allow create: if isValidId(id) &&
        isAuthenticated() &&
        isValidNotificationCreate(request.resource.data) &&
        targetUserBelongsToCompany(request.resource.data.recipientUid, request.resource.data.companyId) &&
        (
          isActiveCompanyMember(request.resource.data.companyId) ||
          (
            callerExists() &&
            hasSameCompany(callerData(), request.resource.data.companyId) &&
            isPendingData(callerData()) &&
            request.resource.data.type == 'account_activation_needed' &&
            request.resource.data.requestId == request.auth.uid &&
            exists(/databases/$(database)/documents/users/$(request.resource.data.recipientUid)) &&
            get(/databases/$(database)/documents/users/$(request.resource.data.recipientUid)).data.role == 'admin'
          )
        );
      allow update: if isValidId(id) &&
        isAuthenticated() &&
        resource.data.recipientUid == request.auth.uid &&
        isActiveCompanyMember(resource.data.companyId) &&
        request.resource.data.diff(resource.data).affectedKeys().hasOnly(['read', 'readAt']) &&
        request.resource.data.read is bool &&
        (!('readAt' in request.resource.data) || request.resource.data.readAt == request.time);
      allow delete: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource.data.recipientUid == request.auth.uid && isActiveCompanyMember(resource.data.companyId))
      );
    }

    // PUSH SUBSCRIPTIONS — strictly owner-only reads (plus Super Admin).
    // Server retrieves recipient subscriptions via Firebase Admin SDK.
    match /push_subscriptions/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource == null && id.matches('^' + request.auth.uid + '_.*$')) ||
        (resource != null && resource.data.userId == request.auth.uid)
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        resource.data.userId == request.auth.uid
      );
      allow create: if isValidId(id) &&
        isValidPushSubscription(request.resource.data) &&
        isActiveCompanyMember(request.resource.data.companyId) &&
        request.resource.data.userId == request.auth.uid &&
        request.resource.data.createdAt == request.time &&
        request.resource.data.updatedAt == request.time;
      allow update: if isValidId(id) &&
        isValidPushSubscription(request.resource.data) &&
        resource.data.userId == request.auth.uid &&
        isActiveCompanyMember(resource.data.companyId) &&
        request.resource.data.userId == resource.data.userId &&
        request.resource.data.companyId == resource.data.companyId &&
        request.resource.data.createdAt == resource.data.createdAt &&
        request.resource.data.updatedAt == request.time;
      allow delete: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() || resource.data.userId == request.auth.uid
      );
    }

    // REQUEST SEQUENCES — strictly bound to {companyId}_{category}
    match /request_sequences/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource == null && id.size() > 9 && (id[id.size()-9:id.size()] == '_employee' || id[id.size()-9:id.size()] == '_material') && isActiveCompanyMember(id[0:id.size()-9])) ||
        (resource != null && isActiveCompanyMember(resource.data.companyId))
      );
      allow list: if isActiveCompanyMember(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidSequenceCreate(request.resource.data) &&
        id == request.resource.data.companyId + '_' + request.resource.data.category &&
        isActiveCompanyMember(request.resource.data.companyId);
      allow update: if isValidId(id) &&
        isValidSequenceUpdate(request.resource.data, resource.data) &&
        id == resource.data.companyId + '_' + resource.data.category &&
        isActiveCompanyMember(resource.data.companyId);
      allow delete: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
    }

    // EMPLOYEE IMPORT AUDITS — immutable company-admin audit records
    match /employee_import_audits/{id} {
      allow get: if isValidId(id) && isCompanyAdmin(resource.data.companyId);
      allow list: if isCompanyAdmin(resource.data.companyId);
      allow create: if isValidId(id) &&
        isValidCompanyId(request.resource.data.companyId) &&
        isCompanyAdmin(request.resource.data.companyId) &&
        request.resource.data.adminUid == request.auth.uid &&
        request.resource.data.keys().hasAll([
          'companyId', 'adminUid', 'adminName', 'adminEmail', 'mode', 'fileName',
          'totalRows', 'createdCount', 'updatedCount', 'skippedCount',
          'failedCount', 'invitationsSentCount', 'createdAt'
        ]) &&
        request.resource.data.keys().hasOnly([
          'companyId', 'adminUid', 'adminName', 'adminEmail', 'mode', 'fileName',
          'totalRows', 'createdCount', 'updatedCount', 'skippedCount',
          'failedCount', 'invitationsSentCount', 'createdAt'
        ]) &&
        request.resource.data.adminName is string && request.resource.data.adminName.size() <= 150 &&
        request.resource.data.adminEmail is string && request.resource.data.adminEmail.size() <= 200 &&
        request.resource.data.fileName is string && request.resource.data.fileName.size() <= 255 &&
        request.resource.data.mode in ['add_only', 'update_existing'] &&
        request.resource.data.totalRows is int && request.resource.data.totalRows >= 0 &&
        request.resource.data.createdCount is int && request.resource.data.createdCount >= 0 &&
        request.resource.data.updatedCount is int && request.resource.data.updatedCount >= 0 &&
        request.resource.data.skippedCount is int && request.resource.data.skippedCount >= 0 &&
        request.resource.data.failedCount is int && request.resource.data.failedCount >= 0 &&
        request.resource.data.invitationsSentCount is int && request.resource.data.invitationsSentCount >= 0 &&
        request.resource.data.createdAt == request.time;
      allow update, delete: if false;
    }

    // ── Commercial SaaS & PayPal Billing Collections ────────────────────────
    // Public plan catalog (read-only for pricing display; server writes only)
    match /saas_plan_catalog/{id} {
      allow read: if true;
      allow write: if false;
    }

    // Company subscriptions — readable by active members (status/banner) and company admins; zero client writes
    match /subscriptions/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        isActiveCompanyMember(id) ||
        ownsCompany(id)
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        isCompanyAdmin(resource.data.companyId)
      );
      allow write: if false;
    }

    // Billing transactions — strictly company admin/owner or Super Admin; zero client writes
    match /billing_transactions/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        isCompanyAdmin(resource.data.companyId) ||
        ownsCompany(resource.data.companyId)
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        isCompanyAdmin(resource.data.companyId)
      );
      allow write: if false;
    }

    // Server-only commercial onboarding, webhook dedup, and audit logs
    match /checkout_intents/{id} {
      allow read, write: if false;
    }

    match /paypal_webhook_events/{id} {
      allow read, write: if false;
    }

    match /billing_audit_logs/{id} {
      allow read, write: if false;
    }

    // Company-scoped multi-tenant memberships (server Admin SDK writes only)
    match /company_memberships/{id} {
      allow get: if isValidId(id) && isAuthenticated() && (
        isSuperAdmin() ||
        (resource == null && id.matches('^.+_' + request.auth.uid + '$')) ||
        (resource != null && (
          resource.data.userId == request.auth.uid ||
          isCompanyAdmin(resource.data.companyId)
        ))
      );
      allow list: if isAuthenticated() && (
        isSuperAdmin() ||
        resource.data.userId == request.auth.uid ||
        isCompanyAdmin(resource.data.companyId)
      );
      allow write: if false;
    }

    match /config/{docId} {
      allow read, write: if false;
    }
  }
}`;
  }
}

export const dataService = new DataService();