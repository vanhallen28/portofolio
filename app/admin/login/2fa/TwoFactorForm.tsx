"use client";
import { useActionState } from "react";
import { verifyTwoFactorAction, type LoginState } from "../actions";

export function TwoFactorForm({ factors, next }: { factors: { id: string; name: string }[]; next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(verifyTwoFactorAction, { error: null });
  return (
    <form action={action} className="adm-login-form" noValidate>
      <input type="hidden" name="next" value={next} />
      {factors.length > 1 ? (
        <label className="adm-field">
          <span className="adm-label">Perangkat</span>
          <select className="adm-select" name="factor" defaultValue={factors[0].id}>
            {factors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
      ) : <input type="hidden" name="factor" value={factors[0]?.id ?? ""} />}
      <label className="adm-field">
        <span className="adm-label">Kode 6 angka</span>
        <input className="adm-input adm-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7}
          placeholder="123 456" required autoFocus />
      </label>
      {state.error ? <p className="adm-error" role="alert">{state.error}</p> : null}
      <button className="adm-btn adm-btn-primary adm-btn-block" type="submit" disabled={pending}>
        {pending ? "Memeriksa…" : "Masuk"}
      </button>
    </form>
  );
}
