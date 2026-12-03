/**
 * Reusable Email Template & Dynamic Variable Renderer
 * Supports both Help Scout-style `{%...%}` and double-brace `{{...}}` variables.
 */

export interface EmailTemplateVariables {
  customerFirstName?: string;
  customerLastName?: string;
  customerFullName?: string;
  customerEmail?: string;
  customerCompany?: string;
  agentName?: string;
  agentFirstName?: string;
  agentEmail?: string;
  agentJobTitle?: string;
  mailboxName?: string;
  mailboxEmail?: string;
  organizationName?: string;
  conversationNumber?: string | number;
  conversationSubject?: string;
  brandColor?: string;
  logoUrl?: string;
}

export interface EmailTemplateRecord {
  id?: string;
  name: string;
  description?: string | null;
  category?: string;
  isDefault?: boolean;
  brandColor: string;
  logoUrl?: string | null;
  headerHtml: string;
  bodyWrapperHtml: string;
  footerHtml: string;
  isActive?: boolean;
}

export const TEMPLATE_VARIABLE_DEFS = [
  { token: "{%customer.firstName%}", label: "Customer First Name" },
  { token: "{%customer.fullName%}", label: "Customer Full Name" },
  { token: "{%customer.email%}", label: "Customer Email" },
  { token: "{%customer.company%}", label: "Customer Company" },
  { token: "{%agent.name%}", label: "Agent Name" },
  { token: "{%agent.email%}", label: "Agent Email" },
  { token: "{%mailbox.name%}", label: "Mailbox Name" },
  { token: "{%mailbox.email%}", label: "Mailbox Email" },
  { token: "{%organization.name%}", label: "Organization Name" },
  { token: "{%conversation.number%}", label: "Ticket #Number" },
  { token: "{%conversation.subject%}", label: "Ticket Subject" },
  { token: "{%email.body%}", label: "Reply Body (Required in Layout)" },
  { token: "{%email.signature%}", label: "Resolved Signature" },
];

export const STARTER_EMAIL_TEMPLATES: EmailTemplateRecord[] = [
  {
    name: "Modern Branded Card",
    description:
      "Clean HelpDesk card layout with colored accent bar, optional logo, and ticket reference footer.",
    category: "layout",
    brandColor: "#2563eb",
    logoUrl: "",
    headerHtml: `<div style="border-top:4px solid {%brand.color%};padding:18px 24px 12px 24px;border-bottom:1px solid #e2e8f0;background:#ffffff;">
  <div style="font-size:15px;font-weight:700;color:#0f172a;">{%mailbox.name%}</div>
  <div style="font-size:11px;color:#64748b;margin-top:2px;">{%organization.name%} · Ticket #{%conversation.number%}</div>
</div>`,
    bodyWrapperHtml: `<div style="background:#f8fafc;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    {%email.header%}
    <div style="padding:22px 24px;font-size:14px;line-height:1.6;color:#1e293b;">
      {%email.body%}
      {%email.signature%}
    </div>
    {%email.footer%}
  </div>
</div>`,
    footerHtml: `<div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;text-align:center;">
  Sent by {%organization.name%} Support ({%mailbox.email%}) · Reference #{%conversation.number%}
</div>`,
  },
  {
    name: "Executive Header Banner",
    description:
      "Full-color branded header banner with high-contrast organization branding and clean white body.",
    category: "layout",
    brandColor: "#1d2b44",
    logoUrl: "",
    headerHtml: `<div style="background:{%brand.color%};padding:20px 24px;color:#ffffff;">
  <div style="font-size:16px;font-weight:700;">{%organization.name%}</div>
  <div style="font-size:12px;opacity:0.85;margin-top:2px;">{%mailbox.name%} · Ticket #{%conversation.number%}</div>
</div>`,
    bodyWrapperHtml: `<div style="background:#f1f5f9;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #cbd5e1;">
    {%email.header%}
    <div style="padding:24px;font-size:14px;line-height:1.6;color:#0f172a;">
      {%email.body%}
      {%email.signature%}
    </div>
    {%email.footer%}
  </div>
</div>`,
    footerHtml: `<div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
  Reply directly to this email to update Ticket #{%conversation.number%} — {%conversation.subject%}.
</div>`,
  },
  {
    name: "Clean Minimalist",
    description:
      "Lightweight plain-looking layout with subtle divider and ticket footer — ideal for personal support.",
    category: "layout",
    brandColor: "#2563eb",
    logoUrl: "",
    headerHtml: "",
    bodyWrapperHtml: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1e293b;max-width:640px;">
  {%email.header%}
  <div>
    {%email.body%}
    {%email.signature%}
  </div>
  {%email.footer%}
</div>`,
    footerHtml: `<div style="margin-top:20px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;">
  {%organization.name%} · Ticket #{%conversation.number%}
</div>`,
  },
];

export function interpolateTemplateVariables(
  html: string,
  vars: EmailTemplateVariables
): string {
  if (!html) return "";

  const customerFull = vars.customerFullName || vars.customerEmail || "Customer";
  const customerFirst =
    vars.customerFirstName || customerFull.split(" ")[0] || "there";
  const customerLast =
    vars.customerLastName || customerFull.split(" ").slice(1).join(" ") || "";
  const agentName = vars.agentName || vars.mailboxName || "Support Team";
  const agentFirst = vars.agentFirstName || agentName.split(" ")[0] || "Support";

  return html
    .replace(/\{%customer\.firstName%\}|\{%customer\.first_name%\}|\{\{customer_first_name\}\}/g, customerFirst)
    .replace(/\{%customer\.lastName%\}|\{%customer\.last_name%\}|\{\{customer_last_name\}\}/g, customerLast)
    .replace(/\{%customer\.fullName%\}|\{%customer\.name%\}|\{\{customer_name\}\}/g, customerFull)
    .replace(/\{%customer\.email%\}|\{\{customer_email\}\}/g, vars.customerEmail || "")
    .replace(/\{%customer\.company%\}|\{\{customer_company\}\}/g, vars.customerCompany || "")
    .replace(/\{%agent\.name%\}|\{\{agent_name\}\}/g, agentName)
    .replace(/\{%agent\.firstName%\}|\{\{agent_first_name\}\}/g, agentFirst)
    .replace(/\{%agent\.email%\}|\{\{agent_email\}\}/g, vars.agentEmail || vars.mailboxEmail || "")
    .replace(/\{%agent\.job_title%\}|\{\{job_title\}\}/g, vars.agentJobTitle || "Support Specialist")
    .replace(/\{%mailbox\.name%\}|\{\{mailbox_name\}\}/g, vars.mailboxName || "Support")
    .replace(/\{%mailbox\.email%\}|\{\{mailbox_email\}\}/g, vars.mailboxEmail || "")
    .replace(/\{%organization\.name%\}|\{\{organization_name\}\}/g, vars.organizationName || "Support Team")
    .replace(/\{%conversation\.number%\}|\{\{conversation_number\}\}/g, String(vars.conversationNumber ?? ""))
    .replace(/\{%conversation\.subject%\}|\{\{conversation_subject\}\}/g, vars.conversationSubject || "")
    .replace(/\{%brand\.color%\}|\{\{brand_color\}\}/g, vars.brandColor || "#2563eb")
    .replace(/\{%brand\.logoUrl%\}|\{\{brand_logo_url\}\}/g, vars.logoUrl || "");
}

export function renderEmailTemplate(params: {
  template: EmailTemplateRecord;
  bodyHtml: string;
  signatureHtml?: string;
  vars: EmailTemplateVariables;
}): string {
  const { template, bodyHtml, signatureHtml = "", vars } = params;
  const mergedVars: EmailTemplateVariables = {
    ...vars,
    brandColor: template.brandColor || vars.brandColor || "#2563eb",
    logoUrl: template.logoUrl || vars.logoUrl || "",
  };

  let logoBlock = "";
  if (mergedVars.logoUrl) {
    logoBlock = `<div style="margin-bottom:10px;"><img src="${mergedVars.logoUrl}" alt="${mergedVars.organizationName || "Logo"}" style="max-height:36px;width:auto;display:block;" /></div>`;
  }

  const resolvedHeader = template.headerHtml
    ? interpolateTemplateVariables(template.headerHtml, mergedVars)
    : "";
  const headerWithLogo = logoBlock
    ? resolvedHeader
      ? resolvedHeader.replace(/^(<div[^>]*>)/i, `$1${logoBlock}`)
      : `<div style="padding:16px 24px 0 24px;">${logoBlock}</div>`
    : resolvedHeader;

  const resolvedFooter = template.footerHtml
    ? interpolateTemplateVariables(template.footerHtml, mergedVars)
    : "";

  const resolvedBody = interpolateTemplateVariables(bodyHtml, mergedVars);
  const resolvedSig = signatureHtml
    ? `<div data-hs-signature="true" style="margin-top:16px;">${interpolateTemplateVariables(
        signatureHtml,
        mergedVars
      )}</div>`
    : "";

  const wrapper =
    template.bodyWrapperHtml ||
    "<div>{%email.header%}{%email.body%}{%email.signature%}{%email.footer%}</div>";

  let output = wrapper
    .replace(/\{%email\.header%\}|\{\{email_header\}\}/g, headerWithLogo)
    .replace(/\{%email\.footer%\}|\{\{email_footer\}\}/g, resolvedFooter)
    .replace(/\{%email\.body%\}|\{\{email_body\}\}/g, resolvedBody)
    .replace(/\{%email\.signature%\}|\{\{email_signature\}\}/g, resolvedSig);

  // If wrapper omitted {%email.body%}, append safely
  if (
    !wrapper.includes("{%email.body%}") &&
    !wrapper.includes("{{email_body}}")
  ) {
    output = `${output}<div>${resolvedBody}${resolvedSig}</div>`;
  }

  return interpolateTemplateVariables(output, mergedVars);
}
