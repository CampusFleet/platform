"use client";

import React, { useState } from "react";
import { Button, Field, Input, Select, Sheet, Textarea } from "@/components/ui";
import { ChatTemplate } from "@/types/chat";

interface NewTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (template: Omit<ChatTemplate, "id" | "createdAt">) => void;
}

export function NewTemplateModal({
  isOpen,
  onClose,
  onAdd,
}: NewTemplateModalProps) {
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [useIn, setUseIn] = useState("all");


  const maxTitleChars = 200;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) return;

    onAdd({
      title: title.trim(),
      message: message.trim(),
      useIn: useIn === "all" ? "All chats" : useIn,
    });

    setTitle("");
    setMessage("");
    setUseIn("all");
    onClose();
  };

  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      title="New quick reply"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="new-template-form" disabled={!title.trim() || !message.trim()}>
            Add quick reply
          </Button>
        </div>
      }
    >
      <form id="new-template-form" onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">Save a message you can send from the message bar.</p>
        <Field label="Title" hint={`${title.length}/${maxTitleChars}`} required>
          <Input type="text" autoComplete="off" maxLength={maxTitleChars} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Running late" required />
        </Field>
        <Field label="Message" required>
          <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Text that will be sent" required />
        </Field>
        <Field label="Use in">
          <Select value={useIn} onChange={(e) => setUseIn(e.target.value)}>
            <option value="all">All chats</option>
          </Select>
        </Field>
      </form>
    </Sheet>
  );
}
