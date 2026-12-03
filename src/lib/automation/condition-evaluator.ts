import { DbClient } from "@/db";

export interface ConversationEvaluationContext {
  organizationId: string;
  conversationId: string;
  mailboxId: string;
  status: string;
  priority: string;
  subject: string;
  bodyText: string;
  customerEmail: string;
  customerDomain: string;
  customerName?: string;
  customerType?: string;
  assignedUserId: string | null;
  assignedTeamId?: string | null;
  hasAttachments: boolean;
  tags: string[];
  createdAt: Date;
  triggerEvent: string;
}

export interface ConditionRule {
  id?: string;
  groupIndex: number;
  parentGroupIndex?: number | null;
  logicalOperator: "AND" | "OR";
  field: string;
  operator: string;
  value: unknown;
  sortOrder?: number;
}

/**
 * Extracts normalized string or array representation of a field from evaluation context.
 */
function extractFieldValue(
  context: ConversationEvaluationContext,
  field: string
): unknown {
  switch (field) {
    case "mailbox_id":
      return context.mailboxId;
    case "status":
      return context.status;
    case "priority":
      return context.priority;
    case "subject":
      return context.subject;
    case "body_text":
      return context.bodyText;
    case "customer_email":
      return context.customerEmail;
    case "customer_domain":
      return context.customerDomain;
    case "customer_type":
      return context.customerType || "standard";
    case "assigned_user_id":
      return context.assignedUserId || "";
    case "assigned_team_id":
      return context.assignedTeamId || "";
    case "has_attachments":
      return Boolean(context.hasAttachments);
    case "conversation_tags":
      return context.tags;
    case "created_at_time":
      return context.createdAt.toISOString();
    default:
      return null;
  }
}

/**
 * Evaluates a single condition comparison.
 */
export function evaluateSingleCondition(
  actual: unknown,
  operator: string,
  targetValue: unknown
): boolean {
  if (operator === "is_empty") {
    if (actual === null || actual === undefined) return true;
    if (typeof actual === "string") return actual.trim().length === 0;
    if (Array.isArray(actual)) return actual.length === 0;
    return false;
  }

  if (operator === "is_not_empty") {
    if (actual === null || actual === undefined) return false;
    if (typeof actual === "string") return actual.trim().length > 0;
    if (Array.isArray(actual)) return actual.length > 0;
    return true;
  }

  // Boolean evaluation for has_attachments
  if (typeof actual === "boolean") {
    const targetBool =
      targetValue === true ||
      targetValue === "true" ||
      targetValue === "1" ||
      targetValue === 1;
    return operator === "equals" ? actual === targetBool : actual !== targetBool;
  }

  // Array evaluation for tags
  if (Array.isArray(actual)) {
    const list = actual.map((x) => String(x).toLowerCase().trim());
    const targetStr = String(targetValue ?? "").toLowerCase().trim();
    const targetArr = Array.isArray(targetValue)
      ? targetValue.map((x) => String(x).toLowerCase().trim())
      : [targetStr];

    switch (operator) {
      case "contains":
      case "in":
        return targetArr.some((t) => list.includes(t));
      case "not_contains":
      case "not_in":
        return !targetArr.some((t) => list.includes(t));
      case "contains_all":
        return targetArr.every((t) => list.includes(t));
      default:
        return false;
    }
  }

  // String / Scalar evaluations
  const actStr = String(actual ?? "").toLowerCase().trim();
  const tarStr = String(targetValue ?? "").toLowerCase().trim();

  switch (operator) {
    case "equals":
      return actStr === tarStr;

    case "not_equals":
      return actStr !== tarStr;

    case "contains":
      return actStr.includes(tarStr);

    case "not_contains":
      return !actStr.includes(tarStr);

    case "starts_with":
      return actStr.startsWith(tarStr);

    case "ends_with":
      return actStr.endsWith(tarStr);

    case "in": {
      const items = Array.isArray(targetValue)
        ? targetValue.map((x) => String(x).toLowerCase().trim())
        : tarStr.split(",").map((s) => s.trim());
      return items.includes(actStr);
    }

    case "not_in": {
      const items = Array.isArray(targetValue)
        ? targetValue.map((x) => String(x).toLowerCase().trim())
        : tarStr.split(",").map((s) => s.trim());
      return !items.includes(actStr);
    }

    case "matches_regex": {
      try {
        const pattern = new RegExp(String(targetValue ?? ""), "i");
        return pattern.test(String(actual ?? ""));
      } catch {
        return false;
      }
    }

    default:
      return false;
  }
}

export interface ConditionEvaluationResult {
  passed: boolean;
  stepResults: Array<{
    field: string;
    operator: string;
    targetValue: unknown;
    actualValue: unknown;
    passed: boolean;
  }>;
}

/**
 * Evaluates the full condition set grouped by groupIndex (Group 0 as root, with nested OR/AND groups).
 */
export function evaluateConditionTree(
  conditions: ConditionRule[],
  context: ConversationEvaluationContext
): ConditionEvaluationResult {
  if (!conditions || conditions.length === 0) {
    return { passed: true, stepResults: [] };
  }

  const stepResults: ConditionEvaluationResult["stepResults"] = [];

  // Group conditions by groupIndex
  const groupsMap = new Map<number, ConditionRule[]>();
  for (const cond of conditions) {
    const gIdx = cond.groupIndex ?? 0;
    if (!groupsMap.has(gIdx)) groupsMap.set(gIdx, []);
    groupsMap.get(gIdx)!.push(cond);
  }

  // Evaluate each group individually
  const groupOutcomes: Array<{ groupIndex: number; passed: boolean }> = [];

  for (const [groupIndex, groupConds] of groupsMap.entries()) {
    if (groupConds.length === 0) continue;

    const op = (groupConds[0].logicalOperator || "AND").toUpperCase();
    const evaluatedConds: boolean[] = [];

    for (const cond of groupConds) {
      const actual = extractFieldValue(context, cond.field);
      const passed = evaluateSingleCondition(actual, cond.operator, cond.value);

      stepResults.push({
        field: cond.field,
        operator: cond.operator,
        targetValue: cond.value,
        actualValue: actual,
        passed,
      });

      evaluatedConds.push(passed);
    }

    const groupPassed =
      op === "OR"
        ? evaluatedConds.some((p) => p)
        : evaluatedConds.every((p) => p);

    groupOutcomes.push({ groupIndex, passed: groupPassed });
  }

  // Root evaluation: all top-level groups must pass (AND between groups)
  const allGroupsPassed =
    groupOutcomes.length === 0 || groupOutcomes.every((g) => g.passed);

  return {
    passed: allGroupsPassed,
    stepResults,
  };
}

