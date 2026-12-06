"use client";

import React, { useState } from "react";
import { Plus, Trash2, MessageSquare } from "lucide-react";
import { Badge, Button, EmptyState, IconButton, useConfirm } from "@/components/ui";
import { SettingsHeader } from "./SettingsHeader";
import { ChatTemplate } from "@/types/chat";
import { NewTemplateModal } from "./NewTemplateModal";

interface MessageTemplatesViewProps {
  templates: ChatTemplate[];
  onAddTemplate: (template: Omit<ChatTemplate, "id" | "createdAt">) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onBack: () => void;
}

export function MessageTemplatesView({
  templates,
  onAddTemplate,
  onDeleteTemplate,
  onBack,
}: MessageTemplatesViewProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const confirm = useConfirm();

  const deleteTemplate = async (tpl: ChatTemplate) => {
    const ok = await confirm({
      title: `Delete “${tpl.title}”?`,
      message: "This quick reply will be removed.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (ok) await onDeleteTemplate(tpl.id);
  };

  return (
    <div className="flex flex-col h-full bg-card overflow-y-auto">
      <SettingsHeader title="Quick replies" onBack={onBack} />

      <div className="p-4 space-y-4 max-w-md w-full">
        <p className="text-sm text-muted-foreground">Saved messages you can send from the message bar. Only you see them.</p>

        <Button variant="secondary" block onClick={() => setIsModalOpen(true)}>
          <Plus aria-hidden className="w-4 h-4" />
          Add quick reply
        </Button>

        {templates.length === 0 ? (
          <EmptyState icon={<MessageSquare className="w-6 h-6" />} title="No quick replies yet">
            Add your first one with the button above.
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {templates.map((tpl) => (
              <li key={tpl.id} className="p-3 rounded-2xl border border-border flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 min-w-0">
                    <span className="text-sm font-semibold text-foreground truncate">{tpl.title}</span>
                    <Badge className="shrink-0">{tpl.useIn || "All chats"}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground line-clamp-2 break-words">{tpl.message}</p>
                </div>
                <IconButton
                  label={`Delete ${tpl.title}`}
                  icon={<Trash2 className="w-4 h-4" />}
                  onClick={() => deleteTemplate(tpl)}
                  className="text-danger hover:bg-danger-soft -mr-1 -mt-1"
                />
              </li>
            ))}
          </ul>
        )}
      </div>

      <NewTemplateModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onAdd={async (newTpl) => {
          await onAddTemplate(newTpl);
        }}
      />
    </div>
  );
}
