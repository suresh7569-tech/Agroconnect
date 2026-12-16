import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthShell from '../components/AuthShell.jsx';
import { Field, Input } from '../components/FormField.jsx';
import OtpStep from '../components/OtpStep.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function RegisterConsumer() {
  const { setSession } = useAuth();
  const nav = useNavigate();

  const [step, setStep] = useState('form'); // 'form' | 'otp'
  const [form, setForm] = useState({
    email: '', phone: '', password: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (k, v) => setForm({ ...form, [k]: v });


  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.registerConsumer(form);
      setStep('otp');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onVerified = ({ token, user }) => {
    setSession({ token, user });
    nav('/dashboard', { replace: true });
  };

  if (step === 'otp') {
    return (
      <AuthShell title="Verify your phone" subtitle="Enter the OTP we sent to complete signup.">
        <OtpStep phone={form.phone} onVerified={onVerified} onBack={() => setStep('form')} />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Shop fresh, chemical-free produce"
      subtitle="Create your consumer account — takes about a minute."
      footer={<>Already have an account? <Link to="/login" className="font-semibold text-leaf-700 hover:underline">Sign in</Link></>}
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" required value={form.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="Mobile number" hint="10-digit Indian mobile (starts with 6-9)">
          <Input required inputMode="numeric" maxLength={10}
            value={form.phone}
            onChange={(e) => set('phone', e.target.value.replace(/\D/g, '').slice(0, 10))} />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input type="password" required minLength={8}
            value={form.password} onChange={(e) => set('password', e.target.value)} />
        </Field>

    

        {error && <p className="text-sm text-red-600">{error}</p>}

        <button type="submit" disabled={busy} className="btn-primary w-full disabled:opacity-60">
          {busy ? 'Creating account…' : 'Create account & send OTP'}
        </button>
      </form>
    </AuthShell>
  );
}
