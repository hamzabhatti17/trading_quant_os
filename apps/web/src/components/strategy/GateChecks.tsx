import React from 'react';
import { GateCheck } from '@quant-os/shared-types';
import { CheckCircle2, XCircle } from 'lucide-react';

/** The requirements of a promotion gate, each with its measured value and limit. */
export function GateChecks({ checks }: { checks: GateCheck[] }) {
  return (
    <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
      {checks.map((c) => (
        <li key={c.key} className="flex items-start gap-2 text-xs">
          {c.passed ? (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-accent-green" aria-label="Passed" />
          ) : (
            <XCircle className="w-4 h-4 flex-shrink-0 text-accent-orange" aria-label="Not met" />
          )}
          <span className="flex-1 text-text-primary">{c.label}</span>
          <span className="text-right">
            <span className={`font-mono font-bold ${c.passed ? 'text-text-primary' : 'text-accent-orange'}`}>
              {c.value}
            </span>
            <span className="block text-[10px] text-text-secondary">{c.limit}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
