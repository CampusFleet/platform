"use client";

import React from "react";
import { BarChart2, Plus, X } from "lucide-react";
import { Button, Field, IconButton, Input, Sheet } from "@/components/ui";

/** Create-poll dialog. Field state is owned by ChatPortalView. */
export function ChatPollSheet({
  open,
  onClose,
  question,
  onQuestionChange,
  options,
  onOptionsChange,
  allowMultiple,
  onAllowMultipleChange,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  question: string;
  onQuestionChange: (v: string) => void;
  options: string[];
  onOptionsChange: (v: string[]) => void;
  allowMultiple: boolean;
  onAllowMultipleChange: (v: boolean) => void;
  onCreate: () => void;
}) {
  const canCreate = Boolean(question.trim()) && options.filter((o) => o.trim()).length >= 2;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New poll"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onCreate} disabled={!canCreate}>
            <BarChart2 aria-hidden className="w-4 h-4" />
            Send poll
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Question">
          <Input type="text" autoComplete="off" placeholder="Ask a question" value={question} onChange={(e) => onQuestionChange(e.target.value)} />
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-foreground mb-1.5">Options</legend>
          {options.map((opt, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <label htmlFor={`poll-opt-${idx}`} className="sr-only">
                Option {idx + 1}
              </label>
              <Input
                id={`poll-opt-${idx}`}
                type="text"
                autoComplete="off"
                placeholder={`Option ${idx + 1}`}
                value={opt}
                onChange={(e) => {
                  const next = [...options];
                  next[idx] = e.target.value;
                  onOptionsChange(next);
                }}
              />
              {options.length > 2 && (
                <IconButton
                  label={`Remove option ${idx + 1}`}
                  icon={<X className="w-4 h-4" />}
                  onClick={() => onOptionsChange(options.filter((_, i) => i !== idx))}
                  className="text-muted-foreground"
                />
              )}
            </div>
          ))}
          {options.length < 8 && (
            <Button variant="ghost" onClick={() => onOptionsChange([...options, ""])} className="text-primary -ml-2">
              <Plus aria-hidden className="w-4 h-4" />
              Add option
            </Button>
          )}
        </fieldset>

        <label className="flex items-center justify-between gap-3 pt-3 border-t border-border cursor-pointer min-h-11">
          <span>
            <span className="block text-sm font-semibold text-foreground">Allow more than one answer</span>
            <span className="block text-xs text-muted-foreground">People can pick several options</span>
          </span>
          <input
            type="checkbox"
            checked={allowMultiple}
            onChange={(e) => onAllowMultipleChange(e.target.checked)}
            className="w-5 h-5 accent-primary shrink-0"
          />
        </label>
      </div>
    </Sheet>
  );
}
