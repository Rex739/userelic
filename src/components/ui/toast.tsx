"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Toast } from "radix-ui";
import { CircleAlert, X } from "lucide-react";

type ToastMessage = { id: number; title: string; description: string; action?: { label: string; onClick: () => void } };
type ToastInput = Omit<ToastMessage, "id">;
const ToastContext = createContext<((message: ToastInput) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<ToastMessage[]>([]);
  const show = useCallback((message: ToastInput) => setMessages((current) => [...current, { ...message, id: Date.now() + Math.random() }]), []);
  return <ToastContext.Provider value={show}><Toast.Provider swipeDirection="right" duration={8000}>
    {children}
    {messages.map((message) => <Toast.Root key={message.id} className="app-toast" onOpenChange={(open) => { if (!open) setMessages((current) => current.filter(({ id }) => id !== message.id)); }}>
      <CircleAlert className="app-toast-icon" size={20} aria-hidden="true" />
      <div className="app-toast-body"><Toast.Title className="app-toast-title">{message.title}</Toast.Title><Toast.Description className="app-toast-description">{message.description}</Toast.Description>
        {message.action && <Toast.Action altText={message.action.label} asChild><button type="button" className="view-link mt-2 cursor-pointer" onClick={message.action.onClick}>{message.action.label}</button></Toast.Action>}
      </div>
      <Toast.Close className="app-toast-close" aria-label="Dismiss notification"><X size={16} /></Toast.Close>
    </Toast.Root>)}
    <Toast.Viewport className="app-toast-viewport" />
  </Toast.Provider></ToastContext.Provider>;
}

export function useToast() {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("ToastProvider is missing.");
  return toast;
}
