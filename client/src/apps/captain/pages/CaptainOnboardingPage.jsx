import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authApi, setAuthSession } from '../../../services/api.js';
import { captainApi } from '../services/captainApi';

const initialForm = {
  name: '', email: '', phone: '', password: '', vehicleNumber: '', vehicleModel: '', vehicleColour: '',
};

export default function CaptainOnboardingPage({ onAuth, user }) {
  const [form, setForm] = useState(initialForm);
  const [document, setDocument] = useState(null);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [registeredCaptain, setRegisteredCaptain] = useState(user?.role === 'CAPTAIN' ? user : null);

  function update(event) {
    setForm({ ...form, [event.target.name]: event.target.value });
  }

  function selectDocument(event) {
    const file = event.target.files?.[0];
    if (!file) return setDocument(null);
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type) || file.size > 600 * 1024) {
      setFieldErrors({ drivingLicence: 'Choose a JPG, PNG, or PDF document no larger than 600 KB.' });
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDocument({ fileName: file.name, contentType: file.type, dataUrl: reader.result });
      } else {
        setError('Could not read the selected document. Please try again.');
      }
    };
    reader.onerror = () => setError('Could not read the selected document. Please try again.');
    reader.readAsDataURL(file);
    setFieldErrors({});
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setFieldErrors({});
    setSubmitting(true);
    try {
      let captainUser = registeredCaptain;
      if (!captainUser) {
        if (user) throw new Error('Sign out before creating a captain account.');
        const registration = await authApi.register({
          name: form.name,
          email: form.email,
          phone: form.phone,
          password: form.password,
          role: 'CAPTAIN',
        });
        captainUser = registration.data.user;
        if (!captainUser || !registration.data.token) {
          throw new Error('The authentication service did not return a captain account and token.');
        }
        setAuthSession(registration.data.token, captainUser);
        setRegisteredCaptain(captainUser);
        onAuth(captainUser);
      }
      if (captainUser.role !== 'CAPTAIN') throw new Error('Only captain accounts can submit a captain application.');

      await captainApi.onboard({
        vehicleNumber: form.vehicleNumber,
        vehicleModel: form.vehicleModel,
        vehicleColour: form.vehicleColour,
        drivingLicence: document,
      });
      setSubmitted(true);
    } catch (requestError) {
      setError(requestError.message);
      setFieldErrors(requestError.details || {});
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return <main className="mx-auto max-w-xl p-6 pt-16"><section className="rounded-3xl bg-white p-8 shadow">
      <p className="text-4xl">✓</p><h1 className="mt-3 text-2xl font-black">Application submitted</h1>
      <p className="mt-2 text-gray-600">Your captain application is pending admin approval. You can go online after approval.</p>
      <Link to="/captain" className="mt-5 inline-block rounded-xl bg-[#FFD400] px-5 py-3 font-black text-[#111111]">Open captain home</Link>
    </section></main>;
  }

  const fields = [
    ...(!registeredCaptain
      ? [['name', 'Full name', 'text'], ['email', 'Email', 'email'], ['phone', 'Phone', 'tel'], ['password', 'Password', 'password']]
      : []),
    ['vehicleNumber', 'Vehicle number', 'text'], ['vehicleModel', 'Vehicle model', 'text'],
    ['vehicleColour', 'Vehicle colour', 'text'],
  ];

  return (
    <main className="mx-auto max-w-xl px-4 py-8">
      <header className="mb-6"><span className="rounded-full bg-[#FFD400] px-3 py-1 text-xs font-black uppercase">Rapido-lite</span>
        <h1 className="mt-4 text-3xl font-black text-[#111111]">Become a captain</h1>
        <p className="mt-2 text-gray-600">Complete your details to apply. Your status will remain pending until review.</p>
      </header>
      <form onSubmit={submit} className="space-y-4 rounded-3xl bg-white p-5 shadow-sm sm:p-7">
        {fields.map(([name, label, type]) => (
          <label key={name} className="block text-sm font-bold text-[#111111]">
            {label}
            <input required name={name} type={type} minLength={name === 'password' ? 8 : undefined} value={form[name]}
              onChange={update} className="mt-1.5 min-h-12 w-full rounded-xl border border-gray-300 px-3 font-normal outline-none focus:border-[#111111]" />
            {fieldErrors[name] && <span className="mt-1 block text-xs text-red-600">{fieldErrors[name]}</span>}
          </label>
        ))}
        <label className="block text-sm font-bold text-[#111111]">
          Driving licence / document
          <input required type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" onChange={selectDocument}
            className="mt-1.5 block min-h-12 w-full rounded-xl border border-gray-300 p-2 text-sm" />
          {fieldErrors.drivingLicence && <span className="mt-1 block text-xs text-red-600">{fieldErrors.drivingLicence}</span>}
        </label>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={submitting || !document} className="min-h-14 w-full rounded-2xl bg-[#FFD400] text-lg font-black text-[#111111] disabled:opacity-60">
          {submitting ? 'Submitting…' : 'Submit application'}
        </button>
      </form>
    </main>
  );
}
