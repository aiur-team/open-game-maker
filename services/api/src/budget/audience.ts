import type {
  AllowanceExceeded,
  BudgetStatus,
  CreateJobAccepted,
  Estimate,
  Job,
  MemberAllowanceExceeded,
  MemberBudgetStatus,
  MemberCreateJobAccepted,
  MemberEstimate,
  MemberJob,
} from '@ogm/contracts';
import { authorize } from '@ogm/policy';
import type { Context } from 'hono';

import { actorFromPrincipal } from '../accounts/actor.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { getBudgetSettings } from './settings.js';
import { toUnits } from './units.js';

// Micro-dollars reach budget admins only (core#2323). Everyone else gets the instance's unit; admins get their
// unchanged shape plus the same unit fields, so one web reader serves both audiences.
export type BudgetAudience = { admin: boolean; units(microUsd: number): number };

export function budgetAudience(c: Context<ApiBindings>): BudgetAudience {
  const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
  const deps = c.get('deps');
  const settings = getBudgetSettings(deps.db, {
    dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
    resetZone: deps.config.resetZoneDefault,
  });
  return {
    admin: authorize(actor, 'admin.budget.set', {}).ok,
    units: (microUsd) => toUnits(microUsd, settings).units,
  };
}

function view<Full extends object, Member extends object>(
  audience: BudgetAudience,
  full: Full,
  member: Member,
): Member | (Member & Full) {
  return audience.admin ? { ...member, ...full } : member;
}

export function jobView(audience: BudgetAudience, job: Job): MemberJob | (MemberJob & Job) {
  const { amountMicroUsd, ...reservation } = job.reservation;
  const member: Omit<Partial<Job>, 'reservation'> &
    Omit<MemberJob, 'reservationUnits' | 'usageUnits' | 'reservationUsedPercent'> = {
    ...job,
    reservation,
  };
  delete member.hardCapMicroUsd;
  delete member.usageMicroUsd;
  delete member.aiurSpendCapMicroUsd;
  return view(audience, job, {
    ...member,
    reservationUnits: audience.units(amountMicroUsd),
    usageUnits: audience.units(job.usageMicroUsd),
    reservationUsedPercent: amountMicroUsd > 0 ? Math.round((job.usageMicroUsd * 100) / amountMicroUsd) : null,
  });
}

export function acceptedView(
  audience: BudgetAudience,
  accepted: CreateJobAccepted,
): MemberCreateJobAccepted | (MemberCreateJobAccepted & CreateJobAccepted) {
  const { amountMicroUsd, ...reservation } = accepted.reservation;
  return view(audience, accepted, { ...accepted, reservation, reservationUnits: audience.units(amountMicroUsd) });
}

export function refusalView(
  audience: BudgetAudience,
  refusal: AllowanceExceeded,
): MemberAllowanceExceeded | (MemberAllowanceExceeded & AllowanceExceeded) {
  const { remainingMicroUsd, ...rest } = refusal;
  return view(audience, refusal, { ...rest, remainingUnits: audience.units(remainingMicroUsd) });
}

export function statusView(
  audience: BudgetAudience,
  status: BudgetStatus,
  label: string,
): MemberBudgetStatus | (MemberBudgetStatus & BudgetStatus) {
  const { remainingMicroUsd, ...rest } = status;
  return view(audience, status, { ...rest, units: audience.units(remainingMicroUsd), label });
}

export function estimateView(
  audience: BudgetAudience,
  estimate: Estimate,
): MemberEstimate | (MemberEstimate & Estimate) {
  const { rangeMicroUsd, ...rest } = estimate;
  return view(audience, estimate, {
    ...rest,
    rangeUnits: [audience.units(rangeMicroUsd[0]), audience.units(rangeMicroUsd[1])],
  });
}
