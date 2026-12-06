'use client';

import { useState } from 'react';
import { Copy, Check } from 'lucide-react';

export default function PersonnelCopyButton({ text }: { text: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      const field = document.createElement('textarea');
      field.value = text;
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.focus();
      field.select();
      let success = false;
      try { success = document.execCommand('copy'); } catch { success = false; }
      field.remove();
      setStatus(success ? 'copied' : 'failed');
    }
  }

  return (
    <button className="button secondary" type="button" onClick={copy} disabled={!text}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', minHeight: 30, fontSize: 12, whiteSpace: 'nowrap' }}
      aria-label="Kopieer persoonlijke planning voor WhatsApp">
      {status === 'copied' ? <Check size={14} /> : <Copy size={14} />}
      <span aria-live="polite">{status === 'copied' ? 'Gekopieerd' : status === 'failed' ? 'Opnieuw proberen' : 'Kopieer WhatsApp'}</span>
    </button>
  );
}
