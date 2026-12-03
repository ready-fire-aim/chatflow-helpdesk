"use client";

import * as React from "react";
import { RecipientEmailInput } from "./recipient-email-input";

interface RecipientPickerProps {
  toEmail: string;
  ccEmails: string[];
  bccEmails: string[];
  onChangeCc: (emails: string[]) => void;
  onChangeBcc: (emails: string[]) => void;
  isNoteMode?: boolean;
}

export function RecipientPicker({
  toEmail,
  ccEmails,
  bccEmails,
  onChangeCc,
  onChangeBcc,
  isNoteMode = false,
}: RecipientPickerProps) {
  const [showCc, setShowCc] = React.useState(ccEmails.length > 0);
  const [showBcc, setShowBcc] = React.useState(bccEmails.length > 0);

  React.useEffect(() => {
    if (ccEmails.length > 0) setShowCc(true);
  }, [ccEmails.length]);

  React.useEffect(() => {
    if (bccEmails.length > 0) setShowBcc(true);
  }, [bccEmails.length]);

  if (isNoteMode) return null;

  return (
    <div className="space-y-1.5 border-b border-slate-200/80 pb-2 text-xs">
      {/* Primary To Row */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-500 w-8">To:</span>
          <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
            {toEmail}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-blue-600">
          {!showCc && (
            <button
              type="button"
              onClick={() => setShowCc(true)}
              className="hover:underline cursor-pointer"
            >
              + CC
            </button>
          )}
          {!showBcc && (
            <button
              type="button"
              onClick={() => setShowBcc(true)}
              className="hover:underline cursor-pointer"
            >
              + BCC
            </button>
          )}
        </div>
      </div>

      {/* CC Row with Customer & Teammate Autocomplete */}
      {showCc && (
        <div className="flex items-start gap-2 pt-1">
          <span className="font-semibold text-slate-500 w-8 pt-1.5 shrink-0">
            CC:
          </span>
          <RecipientEmailInput
            value={ccEmails}
            onChange={onChangeCc}
            placeholder="Search customer or enter CC email..."
            className="flex-1"
          />
        </div>
      )}

      {/* BCC Row with Customer & Teammate Autocomplete */}
      {showBcc && (
        <div className="flex items-start gap-2 pt-1">
          <span className="font-semibold text-slate-500 w-8 pt-1.5 shrink-0">
            BCC:
          </span>
          <RecipientEmailInput
            value={bccEmails}
            onChange={onChangeBcc}
            placeholder="Search customer or enter BCC email..."
            className="flex-1"
          />
        </div>
      )}
    </div>
  );
}
