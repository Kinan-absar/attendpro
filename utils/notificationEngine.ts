import type {
  BaseRequestRecord,
  NotificationType,
  RequestApprovalStep,
  RequestCategory,
  User,
} from '../types.js';
import { userIsAssignedStepApprover } from './workflowEngine.js';

export interface NotificationTarget {
  uid: string;
  name: string;
  email: string;
}

export interface NotificationDispatchPlan {
  type: NotificationType;
  title: string;
  message: string;
  stepTitle?: string;
  requestId: string;
  requestCode: string;
  requestCategory: RequestCategory;
  requestTitle: string;
  link: string;
  recipients: NotificationTarget[];
}

export function buildRequestDeepLinkPath(category: RequestCategory, requestId: string): string {
  return `/requests?id=${encodeURIComponent(requestId)}&category=${encodeURIComponent(category)}`;
}

export function buildRequestAbsoluteUrl(origin: string, category: RequestCategory, requestId: string): string {
  const cleanOrigin = (origin || '').trim().replace(/\/+$/, '');
  const path = buildRequestDeepLinkPath(category, requestId);
  return `${cleanOrigin}/#${path}`;
}

export function resolveStepApproverUsers(
  step: Pick<RequestApprovalStep, 'requiredRole' | 'specificUserId' | 'allowAdminOverride'>,
  staff: Array<Pick<User, 'id' | 'name' | 'email' | 'role' | 'workflowRoles' | 'companyId' | 'disabled' | 'activationStatus'>>,
  excludeUid?: string
): NotificationTarget[] {
  const activeStaff = staff.filter(
    (u) => !u.disabled && u.activationStatus !== 'pending' && u.id && u.email
  );
  const directMatches = activeStaff.filter(
    (u) => u.id !== excludeUid && userIsAssignedStepApprover(step, u)
  );

  const selected =
    directMatches.length > 0
      ? directMatches
      : activeStaff.filter((u) => u.id === excludeUid && userIsAssignedStepApprover(step, u));

  const seen = new Set<string>();
  const targets: NotificationTarget[] = [];
  for (const u of selected) {
    if (seen.has(u.id)) continue;
    seen.add(u.id);
    targets.push({
      uid: u.id,
      name: u.name || u.email,
      email: u.email.trim(),
    });
  }
  return targets;
}

export function buildNewRequestNotifications(
  request: Pick<
    BaseRequestRecord,
    'id' | 'requestCode' | 'category' | 'title' | 'requesterId' | 'requesterName' | 'steps' | 'currentStepIndex'
  >,
  staff: Array<Pick<User, 'id' | 'name' | 'email' | 'role' | 'workflowRoles' | 'companyId' | 'disabled' | 'activationStatus'>>
): NotificationDispatchPlan[] {
  const activeStep = request.steps[request.currentStepIndex] || request.steps[0];
  if (!activeStep) return [];

  const approvers = resolveStepApproverUsers(activeStep, staff, request.requesterId);
  if (approvers.length === 0) return [];

  return [
    {
      type: 'approval_needed',
      title: `Approval Required: #${request.requestCode}`,
      message: `${request.requesterName} submitted "${request.title}" (${activeStep.title})`,
      stepTitle: activeStep.title,
      requestId: request.id,
      requestCode: request.requestCode,
      requestCategory: request.category,
      requestTitle: request.title,
      link: buildRequestDeepLinkPath(request.category, request.id),
      recipients: approvers,
    },
  ];
}

export function buildDecisionNotifications(
  beforeRequest: Pick<
    BaseRequestRecord,
    'id' | 'requestCode' | 'category' | 'title' | 'requesterId' | 'requesterName' | 'steps' | 'currentStepIndex'
  >,
  transition: {
    status: BaseRequestRecord['status'];
    currentStepIndex: number;
    currentStepTitle: string;
    steps: RequestApprovalStep[];
    rejectionReason?: string;
  },
  actor: Pick<User, 'id' | 'name' | 'email'>,
  staff: Array<Pick<User, 'id' | 'name' | 'email' | 'role' | 'workflowRoles' | 'companyId' | 'disabled' | 'activationStatus'>>
): NotificationDispatchPlan[] {
  const plans: NotificationDispatchPlan[] = [];
  const link = buildRequestDeepLinkPath(beforeRequest.category, beforeRequest.id);
  const completedStep = beforeRequest.steps[beforeRequest.currentStepIndex];

  const requesterUser = staff.find((u) => u.id === beforeRequest.requesterId);
  const requesterTarget: NotificationTarget | null =
    requesterUser && requesterUser.email && requesterUser.id !== actor.id
      ? {
          uid: requesterUser.id,
          name: requesterUser.name || beforeRequest.requesterName || requesterUser.email,
          email: requesterUser.email.trim(),
        }
      : null;

  if (transition.status === 'rejected') {
    if (requesterTarget) {
      plans.push({
        type: 'request_rejected',
        title: `Request Rejected: #${beforeRequest.requestCode}`,
        message: `${actor.name} rejected "${beforeRequest.title}"${transition.rejectionReason ? `: ${transition.rejectionReason}` : '.'}`,
        stepTitle: completedStep?.title,
        requestId: beforeRequest.id,
        requestCode: beforeRequest.requestCode,
        requestCategory: beforeRequest.category,
        requestTitle: beforeRequest.title,
        link,
        recipients: [requesterTarget],
      });
    }
    return plans;
  }

  if (transition.status === 'approved') {
    if (requesterTarget) {
      plans.push({
        type: 'request_approved',
        title: `Request Approved: #${beforeRequest.requestCode}`,
        message: `"${beforeRequest.title}" received final approval from ${actor.name}.`,
        stepTitle: completedStep?.title,
        requestId: beforeRequest.id,
        requestCode: beforeRequest.requestCode,
        requestCategory: beforeRequest.category,
        requestTitle: beforeRequest.title,
        link,
        recipients: [requesterTarget],
      });
    }
    return plans;
  }

  // Advanced to next approval step
  if (transition.status === 'pending' && transition.currentStepIndex >= 0) {
    const nextStep = transition.steps[transition.currentStepIndex];
    if (nextStep) {
      const nextApprovers = resolveStepApproverUsers(nextStep, staff, actor.id).filter(
        (t) => t.uid !== beforeRequest.requesterId
      );
      if (nextApprovers.length > 0) {
        plans.push({
          type: 'approval_needed',
          title: `Approval Required: #${beforeRequest.requestCode}`,
          message: `"${beforeRequest.title}" moved to ${nextStep.title} (approved by ${actor.name})`,
          stepTitle: nextStep.title,
          requestId: beforeRequest.id,
          requestCode: beforeRequest.requestCode,
          requestCategory: beforeRequest.category,
          requestTitle: beforeRequest.title,
          link,
          recipients: nextApprovers,
        });
      }
    }

    if (requesterTarget) {
      plans.push({
        type: 'step_approved',
        title: `Step Approved: #${beforeRequest.requestCode}`,
        message: `${actor.name} approved "${completedStep?.title || 'Step'}" on "${beforeRequest.title}". Next: ${transition.currentStepTitle}.`,
        stepTitle: transition.currentStepTitle,
        requestId: beforeRequest.id,
        requestCode: beforeRequest.requestCode,
        requestCategory: beforeRequest.category,
        requestTitle: beforeRequest.title,
        link,
        recipients: [requesterTarget],
      });
    }
  }

  return plans;
}

export function buildCancellationNotifications(
  beforeRequest: Pick<
    BaseRequestRecord,
    'id' | 'requestCode' | 'category' | 'title' | 'requesterId' | 'requesterName' | 'steps' | 'currentStepIndex'
  >,
  actor: Pick<User, 'id' | 'name'>,
  staff: Array<Pick<User, 'id' | 'name' | 'email' | 'role' | 'workflowRoles' | 'companyId' | 'disabled' | 'activationStatus'>>
): NotificationDispatchPlan[] {
  const link = buildRequestDeepLinkPath(beforeRequest.category, beforeRequest.id);
  const activeStep = beforeRequest.steps[beforeRequest.currentStepIndex];
  const targets = new Map<string, NotificationTarget>();

  if (beforeRequest.requesterId !== actor.id) {
    const requester = staff.find((u) => u.id === beforeRequest.requesterId);
    if (requester && requester.email) {
      targets.set(requester.id, {
        uid: requester.id,
        name: requester.name || beforeRequest.requesterName,
        email: requester.email.trim(),
      });
    }
  }

  if (activeStep) {
    for (const t of resolveStepApproverUsers(activeStep, staff, actor.id)) {
      targets.set(t.uid, t);
    }
  }

  const recipients = Array.from(targets.values());
  if (recipients.length === 0) return [];

  return [
    {
      type: 'request_cancelled',
      title: `Request Cancelled: #${beforeRequest.requestCode}`,
      message: `${actor.name} cancelled "${beforeRequest.title}".`,
      stepTitle: activeStep?.title,
      requestId: beforeRequest.id,
      requestCode: beforeRequest.requestCode,
      requestCategory: beforeRequest.category,
      requestTitle: beforeRequest.title,
      link,
      recipients,
    },
  ];
}

export function buildReturnForCorrectionNotifications(
  beforeRequest: Pick<
    BaseRequestRecord,
    'id' | 'requestCode' | 'category' | 'title' | 'requesterId' | 'requesterName' | 'steps' | 'currentStepIndex'
  >,
  transition: {
    currentStepTitle: string;
    returnReason: string;
  },
  actor: Pick<User, 'id' | 'name' | 'email'>,
  staff: Array<Pick<User, 'id' | 'name' | 'email' | 'role' | 'workflowRoles' | 'companyId' | 'disabled' | 'activationStatus'>>
): NotificationDispatchPlan[] {
  const requesterUser = staff.find((u) => u.id === beforeRequest.requesterId);
  if (!requesterUser || !requesterUser.email || requesterUser.id === actor.id) {
    return [];
  }

  const link = buildRequestDeepLinkPath(beforeRequest.category, beforeRequest.id);
  const stepTitle = beforeRequest.steps[beforeRequest.currentStepIndex]?.title || transition.currentStepTitle;

  return [
    {
      type: 'request_returned',
      title: `Correction Requested: #${beforeRequest.requestCode}`,
      message: `${actor.name} returned "${beforeRequest.title}" for correction (${stepTitle}): ${transition.returnReason}`,
      stepTitle,
      requestId: beforeRequest.id,
      requestCode: beforeRequest.requestCode,
      requestCategory: beforeRequest.category,
      requestTitle: beforeRequest.title,
      link,
      recipients: [
        {
          uid: requesterUser.id,
          name: requesterUser.name || beforeRequest.requesterName || requesterUser.email,
          email: requesterUser.email.trim(),
        },
      ],
    },
  ];
}

export function buildResubmittedForCorrectionNotifications(
  updatedRequest: Pick<
    BaseRequestRecord,
    'id' | 'requestCode' | 'category' | 'title' | 'requesterId' | 'requesterName' | 'steps' | 'currentStepIndex' | 'resubmissionNote'
  >,
  requester: Pick<User, 'id' | 'name'>,
  staff: Array<Pick<User, 'id' | 'name' | 'email' | 'role' | 'workflowRoles' | 'companyId' | 'disabled' | 'activationStatus'>>
): NotificationDispatchPlan[] {
  const activeStep = updatedRequest.steps[updatedRequest.currentStepIndex];
  if (!activeStep) return [];

  const approvers = resolveStepApproverUsers(activeStep, staff, requester.id);
  if (approvers.length === 0) return [];

  const requesterName = (requester.name || updatedRequest.requesterName || 'Requester').trim();
  const noteSuffix = updatedRequest.resubmissionNote?.trim()
    ? `: ${updatedRequest.resubmissionNote.trim()}`
    : '.';

  return [
    {
      type: 'approval_needed',
      title: `Corrected & Returned for Approval: #${updatedRequest.requestCode}`,
      message: `${requesterName} updated "${updatedRequest.title}" and returned it to ${activeStep.title}${noteSuffix}`,
      stepTitle: activeStep.title,
      requestId: updatedRequest.id,
      requestCode: updatedRequest.requestCode,
      requestCategory: updatedRequest.category,
      requestTitle: updatedRequest.title,
      link: buildRequestDeepLinkPath(updatedRequest.category, updatedRequest.id),
      recipients: approvers,
    },
  ];
}

export function buildNewUserActivationNotifications(
  newUser: Pick<User, 'id' | 'name' | 'email' | 'department' | 'companyId'>,
  staff: Array<Pick<User, 'id' | 'name' | 'email' | 'role' | 'disabled' | 'activationStatus'>>
): NotificationDispatchPlan[] {
  const activeAdmins = staff.filter(
    (u) =>
      u.role === 'admin' &&
      !u.disabled &&
      u.activationStatus !== 'pending' &&
      u.id &&
      u.email &&
      u.id !== newUser.id
  );

  const seen = new Set<string>();
  const recipients: NotificationTarget[] = [];
  for (const admin of activeAdmins) {
    if (seen.has(admin.id)) continue;
    seen.add(admin.id);
    recipients.push({
      uid: admin.id,
      name: admin.name || admin.email,
      email: admin.email.trim(),
    });
  }

  if (recipients.length === 0) return [];

  const displayName = (newUser.name || newUser.email || 'New Employee').trim();
  const displayEmail = (newUser.email || '').trim();

  return [
    {
      type: 'account_activation_needed',
      title: `New Account Awaiting Activation: ${displayName}`,
      message: `${displayName} (${displayEmail}) signed up and needs admin activation before accessing the app.`,
      stepTitle: 'Account Activation',
      requestId: newUser.id,
      requestCode: 'USER-ACT',
      requestCategory: 'employee',
      requestTitle: `${displayName} — Account Activation`,
      link: `/admin/users?activate=${encodeURIComponent(newUser.id)}`,
      recipients,
    },
  ];
}

export function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderAlertEmailContent(input: {
  type: NotificationType;
  title: string;
  message: string;
  requestCode: string;
  requestCategory: RequestCategory;
  requestTitle: string;
  stepTitle?: string;
  actorName: string;
  requestUrl: string;
}): { subject: string; html: string; text: string } {
  const badgeColor =
    input.type === 'request_approved'
      ? '#059669'
      : input.type === 'request_rejected'
        ? '#e11d48'
        : input.type === 'request_returned'
          ? '#d97706'
          : input.type === 'request_cancelled'
            ? '#64748b'
            : input.type === 'account_activation_needed'
              ? '#d97706'
              : '#4f46e5';

  const typeLabel =
    input.type === 'approval_needed'
      ? 'Action Required'
      : input.type === 'step_approved'
        ? 'Workflow Progress'
        : input.type === 'request_returned'
          ? 'Correction Requested'
          : input.type === 'request_approved'
            ? 'Approved'
            : input.type === 'request_rejected'
              ? 'Rejected'
              : input.type === 'account_activation_needed'
                ? 'Activation Required'
                : 'Cancelled';

  const categoryLabel =
    input.type === 'account_activation_needed'
      ? 'Staff Activation'
      : input.requestCategory === 'material'
        ? 'Material Request'
        : 'Employee Request';
  const subject = `[TeamFlow] ${input.title}`;

  const text = [
    `${input.title}`,
    ``,
    `${input.message}`,
    ``,
    `Request: #${input.requestCode} — ${input.requestTitle}`,
    `Category: ${categoryLabel}`,
    input.stepTitle ? `Workflow Step: ${input.stepTitle}` : null,
    `Updated By: ${input.actorName}`,
    ``,
    `Open Request: ${input.requestUrl}`,
  ]
    .filter((line) => line !== null)
    .join('\n');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;border-bottom:1px solid #f1f5f9;">
          <span style="display:inline-block;padding:4px 10px;border-radius:6px;background:${badgeColor};color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;">
            ${escapeHtml(typeLabel)}
          </span>
          <h1 style="margin:12px 0 4px;font-size:20px;line-height:1.3;color:#0f172a;">${escapeHtml(input.title)}</h1>
          <p style="margin:0;font-size:13px;color:#64748b;">TeamFlow Workflow Alerts</p>
        </td>
      </tr>
      <tr>
        <td style="padding:24px 28px;">
          <p style="margin:0 0 18px;font-size:15px;line-height:1.55;color:#334155;">${escapeHtml(input.message)}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin-bottom:22px;">
            <tr>
              <td style="padding:14px 16px;font-size:13px;line-height:1.6;color:#334155;">
                <div><strong>Request Code:</strong> #${escapeHtml(input.requestCode)}</div>
                <div><strong>Title:</strong> ${escapeHtml(input.requestTitle)}</div>
                <div><strong>Category:</strong> ${escapeHtml(categoryLabel)}</div>
                ${input.stepTitle ? `<div><strong>Step:</strong> ${escapeHtml(input.stepTitle)}</div>` : ''}
                <div><strong>Triggered By:</strong> ${escapeHtml(input.actorName)}</div>
              </td>
            </tr>
          </table>
          <a href="${escapeHtml(input.requestUrl)}" style="display:inline-block;padding:12px 22px;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;border-radius:10px;">
            Open Request
          </a>
          <p style="margin:16px 0 0;font-size:12px;color:#64748b;word-break:break-all;">
            Direct link: <a href="${escapeHtml(input.requestUrl)}" style="color:#4f46e5;">${escapeHtml(input.requestUrl)}</a>
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}
