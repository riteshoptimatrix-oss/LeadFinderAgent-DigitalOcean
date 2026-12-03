'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import api from '@/src/lib/axios';
import { AxiosError } from 'axios';
import { Eye, EyeOff, Mail, Lock, ArrowRight, ArrowLeft, User, Building, CheckCircle2, MapPin } from 'lucide-react';
import AuthBrandPanel from '@/src/components/AuthBrandPanel';
import AuthRightPanel from '@/src/components/AuthRightPanel';
import AuthFooter from '@/src/components/AuthFooter';
import PublicNavbar from '@/src/components/PublicNavbar';
import { Country, State } from 'country-state-city';
import Select from 'react-select';

const selectStyles = {
  control: (base: any, state: any) => ({
    ...base,
    backgroundColor: 'rgba(248, 250, 252, 0.6)',
    borderColor: state.isFocused ? '#c1121f' : '#e2e8f0',
    borderRadius: '0.75rem',
    padding: '0.2rem 0.5rem',
    paddingLeft: '2rem',
    minHeight: '46px',
    boxShadow: state.isFocused ? '0 0 0 4px rgba(193, 18, 31, 0.1)' : 'none',
    '&:hover': {
      borderColor: state.isFocused ? '#c1121f' : '#e2e8f0'
    },
    transition: 'all 0.2s',
  }),
  valueContainer: (base: any) => ({
    ...base,
    padding: '0',
  }),
  input: (base: any) => ({
    ...base,
    margin: '0',
    padding: '0',
  }),
  placeholder: (base: any) => ({
    ...base,
    color: '#94a3b8',
    fontSize: '0.875rem',
  }),
  singleValue: (base: any) => ({
    ...base,
    color: '#0f172a',
    fontSize: '0.875rem',
  }),
  menu: (base: any) => ({
    ...base,
    borderRadius: '0.75rem',
    border: '1px solid #e2e8f0',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06)',
    overflow: 'hidden',
    zIndex: 50,
  }),
  option: (base: any, state: any) => ({
    ...base,
    backgroundColor: state.isSelected ? '#c1121f' : state.isFocused ? '#f1f5f9' : 'white',
    color: state.isSelected ? 'white' : '#0f172a',
    fontSize: '0.875rem',
    cursor: 'pointer',
    '&:active': {
      backgroundColor: '#a00d18',
    },
  }),
};

export default function RegisterPage() {
  const [step, setStep] = useState(1);
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [selectedCountry, setSelectedCountry] = useState('IN');
  const [selectedState, setSelectedState] = useState('');

  const countries = Country.getAllCountries().map(c => ({ value: c.isoCode, label: c.name }));
  const states = selectedCountry ? State.getStatesOfCountry(selectedCountry).map(s => ({ value: s.isoCode, label: s.name })) : [];

  const phoneCode = selectedCountry ? Country.getCountryByCode(selectedCountry)?.phonecode : '91';
  const flag = selectedCountry ? Country.getCountryByCode(selectedCountry)?.flag : '🇮🇳';

  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const validatePassword = (pass: string) => {
    return {
      length: pass.length >= 8,
      upper: /[A-Z]/.test(pass),
      lower: /[a-z]/.test(pass),
      number: /[0-9]/.test(pass),
      special: /[@$!%*?&#^]/.test(pass)
    };
  };

  const passValidation = validatePassword(password);
  const isPasswordValid = Object.values(passValidation).every(Boolean);
  const isPasswordsMatch = password === confirmPassword && password.length > 0;

  const nextStep = () => {
    setError('');
    if (step === 1) {
      if (!fullName.trim() || !email.trim()) {
        setError('Please enter your full name and email address.');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setError('Please enter a valid email address.');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (!selectedCountry || !selectedState || !mobileNumber || !companyName.trim()) {
        setError('Please fill in all location and company details.');
        return;
      }
      if (mobileNumber.length < 7) {
        setError('Please enter a valid mobile number.');
        return;
      }
      setStep(3);
    }
  };

  const prevStep = () => {
    setError('');
    setStep((s) => Math.max(1, s - 1));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step !== 3) {
      nextStep();
      return;
    }

    setError('');
    setSuccess('');

    if (!isPasswordValid) {
      setError('Password does not meet all requirements.');
      return;
    }

    if (!isPasswordsMatch) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);

    try {
      await api.post('/auth/register', {
        email: email.trim(),
        password,
        full_name: fullName.trim(),
        mobile_number: mobileNumber,
        country: selectedCountry,
        state: selectedState,
        company_name: companyName.trim()
      });

      setSuccess('Account Created! Your 7-day free trial is now active. Redirecting to Login...');
      setTimeout(() => {
        router.push('/login');
      }, 2000);
    } catch (err) {
      if (err instanceof AxiosError && err.response) {
        const data = err.response.data;
        let errMsg = 'Registration failed.';
        if (data.error && data.error.message) {
          errMsg = data.error.message;
          if (data.error.code === 'VALIDATION_ERROR' && data.error.details?.errors?.length > 0) {
            errMsg = data.error.details.errors[0].message;
          }
        } else if (data.detail) {
          errMsg = typeof data.detail === 'string' ? data.detail : 'Validation error.';
        }
        setError(errMsg);
      } else {
        setError('An unexpected server error occurred.');
      }
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-transparent">
      <PublicNavbar />
      <div className="flex flex-1">
        <AuthBrandPanel mode="register" />

      {/* Form panel */}
      <AuthRightPanel mode="register">

            {/* Progress Bar */}
            <div className="mb-8">
              <div className="flex items-center justify-between relative">
                <div className="absolute left-0 top-1/2 -translate-y-1/2 w-full h-1 bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-[#c1121f] transition-all duration-500 ease-out" style={{ width: `${((step - 1) / 2) * 100}%` }} />
                </div>
                {[1, 2, 3].map((s) => (
                  <div key={s} className={`relative z-10 w-8 h-8 flex items-center justify-center rounded-full text-xs font-semibold transition-all duration-300 ${step >= s ? 'bg-[#c1121f] text-white shadow-md shadow-[#c1121f]/20' : 'bg-slate-100 text-slate-400 border border-slate-200'}`}>
                    {s < step ? <CheckCircle2 className="w-4 h-4" /> : s}
                  </div>
                ))}
              </div>
              <div className="flex justify-between mt-2 text-[10px] font-medium text-slate-400 uppercase tracking-wider px-1">
                <span className={step >= 1 ? 'text-[#c1121f] transition-colors duration-300' : ''}>Personal</span>
                <span className={step >= 2 ? 'text-[#c1121f] transition-colors duration-300' : ''}>Company</span>
                <span className={step >= 3 ? 'text-[#c1121f] transition-colors duration-300' : ''}>Security</span>
              </div>
            </div>

            <div className="mb-7">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                {step === 1 ? 'Personal Details' : step === 2 ? 'Company Details' : 'Secure Account'}
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                {step === 1 ? 'Tell us a bit about yourself.' : step === 2 ? 'Where is your business located?' : 'Choose a strong password.'}
              </p>
            </div>

            <form className="space-y-5" onSubmit={handleSubmit} noValidate>
              {error && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="p-3.5 text-sm text-red-700 bg-red-50 rounded-xl border border-red-100 flex items-start gap-2.5 animate-fade-up"
                >
                  <span className="w-1.5 h-1.5 mt-1.5 rounded-full bg-red-500 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
              {success && (
                <div
                  role="status"
                  aria-live="polite"
                  className="p-3.5 text-sm text-emerald-700 bg-emerald-50 rounded-xl border border-emerald-100 flex items-start gap-2.5 animate-fade-up"
                >
                  <span className="w-1.5 h-1.5 mt-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                  <span>{success}</span>
                </div>
              )}

              <div className="space-y-4">
                {/* STEP 1 */}
                {step === 1 && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label htmlFor="reg-full-name" className="block text-sm font-medium text-slate-700">Full Name</label>
                      <div className="relative">
                        <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                        <input
                          id="reg-full-name"
                          type="text"
                          autoComplete="name"
                          required
                          aria-invalid={Boolean(error && !fullName.trim())}
                          className="w-full pl-10 pr-3 py-3 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:ring-4 focus:ring-[#c1121f]/10 focus:border-[#c1121f] text-slate-900 transition-all outline-none placeholder:text-slate-400 text-sm"
                          placeholder="Enter your full name"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="reg-email" className="block text-sm font-medium text-slate-700">Email Address</label>
                      <div className="relative">
                        <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                        <input
                          id="reg-email"
                          type="email"
                          autoComplete="email"
                          required
                          aria-invalid={Boolean(error)}
                          className="w-full pl-10 pr-3 py-3 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:ring-4 focus:ring-[#c1121f]/10 focus:border-[#c1121f] text-slate-900 transition-all outline-none placeholder:text-slate-400 text-sm"
                          placeholder="Enter your email address"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 2 */}
                {step === 2 && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label htmlFor="country-select-input" className="block text-sm font-medium text-slate-700">Country</label>
                        <div className="relative">
                          <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 z-10" aria-hidden="true" />
                          <Select
                            inputId="country-select-input"
                            options={countries}
                            value={countries.find(c => c.value === selectedCountry)}
                            onChange={(option) => {
                              setSelectedCountry(option?.value || '');
                              setSelectedState('');
                            }}
                            styles={selectStyles}
                            placeholder="Country"
                            className="text-sm"
                            classNamePrefix="react-select"
                            instanceId="country-select"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="state-select-input" className="block text-sm font-medium text-slate-700">State</label>
                        <div className="relative">
                          <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 z-10" aria-hidden="true" />
                          <Select
                            inputId="state-select-input"
                            options={states}
                            value={states.find(s => s.value === selectedState) || null}
                            onChange={(option) => setSelectedState(option?.value || '')}
                            styles={selectStyles}
                            placeholder="State"
                            isDisabled={!selectedCountry || states.length === 0}
                            className="text-sm"
                            classNamePrefix="react-select"
                            instanceId="state-select"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="reg-mobile" className="block text-sm font-medium text-slate-700">Mobile Number</label>
                      <div className="flex relative">
                        <span className="inline-flex items-center px-3 border border-r-0 border-slate-200 rounded-l-xl bg-slate-100 text-slate-600 text-sm shrink-0">
                          {flag} +{phoneCode}
                        </span>
                        <input
                          id="reg-mobile"
                          type="tel"
                          autoComplete="tel-national"
                          inputMode="numeric"
                          required
                          pattern="[0-9]*"
                          className="w-full pl-3 pr-3 py-3 bg-slate-50/60 border border-slate-200 rounded-r-xl focus:bg-white focus:ring-4 focus:ring-[#c1121f]/10 focus:border-[#c1121f] text-slate-900 transition-all outline-none placeholder:text-slate-400 text-sm"
                          placeholder="Enter mobile number"
                          value={mobileNumber}
                          onChange={(e) => setMobileNumber(e.target.value.replace(/\D/g, ''))}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="reg-company" className="block text-sm font-medium text-slate-700">Company Name</label>
                      <div className="relative">
                        <Building className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                        <input
                          id="reg-company"
                          type="text"
                          autoComplete="organization"
                          required
                          className="w-full pl-10 pr-3 py-3 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:ring-4 focus:ring-[#c1121f]/10 focus:border-[#c1121f] text-slate-900 transition-all outline-none placeholder:text-slate-400 text-sm"
                          placeholder="Enter your company name"
                          value={companyName}
                          onChange={(e) => setCompanyName(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* STEP 3 */}
                {step === 3 && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label htmlFor="reg-password" className="block text-sm font-medium text-slate-700">Password</label>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                        <input
                          id="reg-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          className="w-full pl-10 pr-12 py-3 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:ring-4 focus:ring-[#c1121f]/10 focus:border-[#c1121f] text-slate-900 transition-all outline-none placeholder:text-slate-400 text-sm"
                          placeholder="Create password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-700 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {password.length > 0 && (
                        <div className="flex gap-2 text-xs flex-wrap mt-2">
                          <span className={passValidation.length ? 'text-green-600' : 'text-slate-500'}>8+ chars</span>
                          <span className={passValidation.upper ? 'text-green-600' : 'text-slate-500'}>ABC</span>
                          <span className={passValidation.lower ? 'text-green-600' : 'text-slate-500'}>abc</span>
                          <span className={passValidation.number ? 'text-green-600' : 'text-slate-500'}>123</span>
                          <span className={passValidation.special ? 'text-green-600' : 'text-slate-500'}>@#$</span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="reg-confirm-password" className="block text-sm font-medium text-slate-700">Confirm Password</label>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                        <input
                          id="reg-confirm-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          className="w-full pl-10 pr-11 py-3 bg-slate-50/60 border border-slate-200 rounded-xl focus:bg-white focus:ring-4 focus:ring-[#c1121f]/10 focus:border-[#c1121f] text-slate-900 transition-all outline-none placeholder:text-slate-400 text-sm"
                          placeholder="Re-enter password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                        />
                      </div>
                      {confirmPassword.length > 0 && (
                        <p className={`text-xs mt-1 ${isPasswordsMatch ? 'text-green-600' : 'text-red-500'}`}>
                          {isPasswordsMatch ? 'Passwords match' : 'Passwords do not match'}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-2 flex gap-3">
                {step > 1 && (
                  <button
                    type="button"
                    onClick={prevStep}
                    disabled={loading}
                    className="flex-1 py-3 px-4 flex justify-center items-center gap-2 text-sm font-medium rounded-xl text-slate-700 bg-slate-100 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 transition-all active:scale-[0.99] disabled:opacity-50"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back
                  </button>
                )}

                {step < 3 ? (
                  <button
                    type="button"
                    onClick={nextStep}
                    className="flex-[2] py-3 px-4 flex justify-center items-center gap-2 text-sm font-medium rounded-xl text-white bg-[#c1121f] hover:bg-[#a00d18] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#c1121f]/30 shadow-lg shadow-[#c1121f]/20 transition-all active:scale-[0.99]"
                  >
                    Next <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={loading || !isPasswordValid || !isPasswordsMatch}
                    className="flex-[2] py-3 px-4 flex justify-center items-center gap-2 text-sm font-medium rounded-xl text-white bg-[#c1121f] hover:bg-[#a00d18] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#c1121f]/30 shadow-lg shadow-[#c1121f]/20 transition-all active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        Creating Account...
                      </>
                    ) : (
                      <>Create Account <CheckCircle2 className="w-4 h-4" /></>
                    )}
                  </button>
                )}
              </div>

              <p className="text-xs text-center text-slate-500 leading-relaxed">
                By creating an account, you agree to our{' '}
                <Link href="/terms-conditions" className="font-semibold text-slate-700 hover:text-[#c1121f] underline underline-offset-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]">
                  Terms &amp; Conditions
                </Link>{' '}
                and{' '}
                <Link href="/privacy-policy" className="font-semibold text-slate-700 hover:text-[#c1121f] underline underline-offset-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]">
                  Privacy Policy
                </Link>
                .
              </p>

              <div className="text-center text-sm text-slate-600">
                Already have an account?{' '}
                <Link href="/login" className="font-semibold text-[#c1121f] hover:text-[#a00d18] transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c1121f]">
                  Sign In
                </Link>
              </div>
            </form>
      </AuthRightPanel>
      </div>
      <AuthFooter />
    </div>
  );
}
