export interface InterpolationContext {
  customerName?: string | null;
  customerEmail?: string | null;
  conversationNumber?: number | string | null;
  subject?: string | null;
  agentName?: string | null;
  mailboxName?: string | null;
}

export function interpolateVariables(
  template: string,
  context: InterpolationContext
): string {
  if (!template) return "";

  const fullName = context.customerName?.trim() || "";
  const firstName = fullName ? fullName.split(" ")[0] : "there";
  const agentFullName = context.agentName?.trim() || "Support";
  const agentFirstName = agentFullName ? agentFullName.split(" ")[0] : "Support";

  const replacements: Record<string, string> = {
    "{%customer.first_name%}": firstName,
    "{%customer.name%}": fullName || "Customer",
    "{%customer.email%}": context.customerEmail || "",
    "{%ticket.number%}": context.conversationNumber
      ? `#${context.conversationNumber}`
      : "",
    "{%ticket.subject%}": context.subject || "",
    "{%agent.first_name%}": agentFirstName,
    "{%agent.name%}": agentFullName,
    "{%mailbox.name%}": context.mailboxName || "Support",
  };

  let result = template;
  for (const [key, val] of Object.entries(replacements)) {
    result = result.split(key).join(val);
  }

  return result;
}

