import React, { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

/** Shared by the Risk and Testnet orders pages. */

export const MAIN = 'bg-accent-blue font-semibold text-bg-base hover:bg-accent-blue/90';
export const PLAIN = 'border border-border-default bg-bg-elevated text-text-primary hover:bg-border-default';

export const money = (n: number, sign = false) => {
  const cents = Math.round(n * 100);
  const digits = cents % 100 === 0 ? 0 : 2;
  return `${cents < 0 ? '−' : sign && cents > 0 ? '+' : ''}$${Math.abs(cents / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
export const price = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });
export const when = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

export function Panel({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-border-default bg-bg-surface p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function CodeInput({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  return (
    <label className="block text-xs text-text-secondary">
      Code from your authenticator app
      <Input
        className="mt-1 max-w-32 tabular-nums" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      />
    </label>
  );
}

/** Asks for a reason, and for a typed word when trading would start again. */
export function ReasonDialog({ title, text, word, askCode, button, onClose, onSubmit, pending }: {
  title: string; text: string; word?: string; askCode?: boolean; button: string; pending: boolean;
  onClose: () => void; onSubmit: (reason: string, code: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [code, setCode] = useState('');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="border-border-default bg-bg-surface text-text-primary sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="text-text-secondary">{text}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(reason.trim(), code);
          }}
        >
          <label className="block text-xs text-text-secondary">
            Reason
            <Input autoFocus className="mt-1" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
          {word && (
            <label className="block text-xs text-text-secondary">
              Type {word} to confirm
              <Input className="mt-1" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
            </label>
          )}
          {askCode && <CodeInput value={code} onChange={setCode} />}
          <Button type="submit" className={MAIN} disabled={pending || reason.trim().length < 3 || (!!word && typed !== word) || (askCode && code.length !== 6)}>
            {button}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
