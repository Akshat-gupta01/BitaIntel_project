/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Card } from '@/components/ui/Card';
import {
  Mail,
  Smartphone,
  Lock,
  Eye,
  EyeOff,
  Sparkles,
  CheckCircle2,
  ShieldCheck,
  Building2,
  UserCheck,
  ArrowRight,
} from 'lucide-react';
import { toast } from 'sonner';
import { saveVendorDossierToStorage } from '@/config/initialVendorDossier';
import * as authService from '@services/auth.service';

export function Step1QuickRegisterForm() {
  const router = useRouter();
  const { registerStep1 } = useAuth();

  const [formData, setFormData] = useState({
    authorizedName: '',
    designation: '',
    companyName: '',
    email: '',
    mobile: '',
    password: '',
    confirmPassword: '',
    emailOtp: '',
    mobileOtp: '',
    emailVerified: false,
    mobileVerified: false,
    acceptTerms: true,
  });

  const [showPassword, setShowPassword] = useState(false);
  const [otpsDispatched, setOtpsDispatched] = useState(false);
  const [sendingOtps, setSendingOtps] = useState(false);
  const [verifyingOtps, setVerifyingOtps] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<{ emailOtp?: string; mobileOtp?: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Quick fill demo sample data (OTP must still be requested & verified)
  function handleFillSample() {
    const uniqueSuffix = Date.now().toString().slice(-4);
    setFormData({
      authorizedName: 'Kavita Rao',
      designation: 'Managing Partner & Authorized Signatory',
      companyName: 'GreenLeaf Herbal Extracts & Organics LLP',
      email: `kavita.${uniqueSuffix}@greenleafextracts.in`,
      mobile: '+91 98450 ' + uniqueSuffix.padStart(5, '1'),
      password: 'SecurePassword2026@',
      confirmPassword: 'SecurePassword2026@',
      emailOtp: '',
      mobileOtp: '',
      emailVerified: false,
      mobileVerified: false,
      acceptTerms: true,
    });
    setOtpsDispatched(false);
    setDevOtpHint(null);
    toast.success('Sample Enterprise Profile Loaded', {
      description: `Click "Send Verification OTPs" to verify email and mobile for kavita.${uniqueSuffix}@greenleafextracts.in.`,
    });
  }

  async function handleSendDualOtps() {
    if (!formData.authorizedName || !formData.email || !formData.mobile || !formData.companyName) {
      toast.error('Missing Required Fields', {
        description: 'Please enter your company name, full name, email, and mobile number.',
      });
      return;
    }
    if (!formData.password || formData.password.length < 8) {
      toast.error('Password Requirements', {
        description: 'Password must be at least 8 characters long.',
      });
      return;
    }
    if (formData.password !== formData.confirmPassword) {
      toast.error('Passwords Do Not Match', {
        description: 'Please confirm password carefully.',
      });
      return;
    }

    setSendingOtps(true);
    try {
      const res: any = await authService.sendOtp({
        email: formData.email.trim(),
        mobile: formData.mobile.trim(),
        purpose: 'registration',
      });
      const hint = res?.data?.mockOtpHint;
      setDevOtpHint(
        hint && typeof hint === 'object'
          ? { emailOtp: hint.emailOtp, mobileOtp: hint.mobileOtp }
          : null
      );
      setFormData((prev) => ({
        ...prev,
        emailOtp: '',
        mobileOtp: '',
        emailVerified: false,
        mobileVerified: false,
      }));
      setOtpsDispatched(true);
      toast.success('Verification Codes Sent', {
        description:
          hint?.emailOtp && hint?.mobileOtp
            ? `OTPs sent to ${formData.email} & ${formData.mobile}. (Dev OTPs — Email: ${hint.emailOtp}, Mobile: ${hint.mobileOtp})`
            : `Security OTPs dispatched to ${formData.email} and ${formData.mobile}`,
      });
    } catch (err: any) {
      toast.error('Could not dispatch OTP', {
        description: err.message || 'Server communication failed.',
      });
    } finally {
      setSendingOtps(false);
    }
  }

  async function verifyDualOtpsStrict(): Promise<boolean> {
    const cleanEmailOtp = formData.emailOtp.trim();
    const cleanMobileOtp = formData.mobileOtp.trim();

    if (!cleanEmailOtp || !cleanMobileOtp) {
      toast.error('Missing OTP Codes', {
        description: 'Please enter both the Email OTP and Mobile OTP before verifying.',
      });
      return false;
    }

    setVerifyingOtps(true);
    try {
      await authService.verifyOtp({
        email: formData.email.trim(),
        emailOtp: cleanEmailOtp,
        mobile: formData.mobile.trim(),
        mobileOtp: cleanMobileOtp,
        purpose: 'registration',
      });
      setFormData((prev) => ({
        ...prev,
        emailVerified: true,
        mobileVerified: true,
      }));
      toast.success('Dual Channel OTPs Verified', {
        description: 'Email and Mobile security verified for authorized signatory.',
      });
      return true;
    } catch (err: any) {
      setFormData((prev) => ({
        ...prev,
        emailVerified: false,
        mobileVerified: false,
      }));
      toast.error('Invalid OTP Code', {
        description: err.message || 'Incorrect or expired Email / Mobile OTPs.',
      });
      return false;
    } finally {
      setVerifyingOtps(false);
    }
  }

  async function handleSubmitAccount(e: React.FormEvent) {
    e.preventDefault();

    if (!formData.companyName.trim()) {
      toast.error('Please enter your Registered Legal Company Name.');
      return;
    }
    if (!formData.authorizedName.trim()) {
      toast.error('Please enter Authorized Signatory Name.');
      return;
    }
    if (!formData.designation.trim()) {
      toast.error('Please enter your Corporate Designation.');
      return;
    }
    if (!formData.email.trim() || !formData.email.includes('@')) {
      toast.error('Please enter a valid Corporate Email.');
      return;
    }
    if (!formData.mobile.trim() || formData.mobile.length < 10) {
      toast.error('Please enter a valid Signatory Mobile Number.');
      return;
    }
    if (!formData.password || formData.password.length < 8) {
      toast.error('Password must be at least 8 characters.');
      return;
    }
    if (formData.password !== formData.confirmPassword) {
      toast.error('Passwords do not match.');
      return;
    }
    if (!formData.acceptTerms) {
      toast.error('You must accept the Terms of Service to register.');
      return;
    }
    if (!otpsDispatched && (!formData.emailVerified || !formData.mobileVerified)) {
      toast.error('OTP Verification Required', {
        description: 'Please click "Send Verification OTPs" and verify both Email & Mobile OTPs first.',
      });
      return;
    }

    setIsSubmitting(true);

    try {
      // If OTPs aren't verified yet, validate them strictly against backend before registering
      if (!formData.emailVerified || !formData.mobileVerified) {
        const otpOk = await verifyDualOtpsStrict();
        if (!otpOk) {
          setIsSubmitting(false);
          return;
        }
      }

      // Register user in backend & AuthContext
      await registerStep1({
        authorizedName: formData.authorizedName,
        designation: formData.designation,
        email: formData.email,
        mobile: formData.mobile,
        companyName: formData.companyName,
        password: formData.password,
      });

      saveVendorDossierToStorage();

      toast.success('Account Successfully Registered!', {
        description: `Welcome to BITAINTEL, ${formData.authorizedName}. Your workspace is ready.`,
      });

      router.push('/demo/dashboard/vendor');
    } catch (err: any) {
      setIsSubmitting(false);
      toast.error('Registration Failed', {
        description: err.message || 'Could not complete registration. Please check fields.',
      });
    }
  }

  return (
    <Card className="rounded-3xl border border-slate-200/90 bg-white/95 p-6 sm:p-9 shadow-xl backdrop-blur-xl">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-5 mb-6">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900">
            Create Your Vendor Account
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Register your enterprise to establish verified credibility and connect directly with corporate buyers.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleFillSample}
          className="text-xs shrink-0 border-primary-300 text-primary-700 hover:bg-primary-50 h-8 font-bold"
        >
          <Sparkles className="size-3.5 mr-1.5 text-primary-600" />
          Fill Sample Data
        </Button>
      </div>

      <form onSubmit={handleSubmitAccount} className="space-y-5">
        {/* Company Name */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Registered Company / Entity Legal Name <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <Building2 className="absolute left-3 top-2.5 size-4 text-slate-400" />
            <Input
              required
              value={formData.companyName}
              onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
              placeholder="e.g. GreenLeaf Herbal Extracts & Organics LLP"
              className="pl-9 text-sm font-semibold text-slate-900"
            />
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            As registered with MCA or State Commercial Tax Authority
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {/* Authorized Person */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Authorized Representative Full Name <span className="text-rose-500">*</span>
            </label>
            <Input
              required
              value={formData.authorizedName}
              onChange={(e) => setFormData({ ...formData, authorizedName: e.target.value })}
              placeholder="e.g. Kavita Rao"
              className="text-sm font-medium"
            />
          </div>

          {/* Designation */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Official Corporate Designation <span className="text-rose-500">*</span>
            </label>
            <Input
              required
              value={formData.designation}
              onChange={(e) => setFormData({ ...formData, designation: e.target.value })}
              placeholder="e.g. Managing Partner / Director"
              className="text-sm font-medium"
            />
          </div>

          {/* Email */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Official Corporate Email <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-2.5 size-4 text-slate-400" />
              <Input
                required
                type="email"
                value={formData.email}
                onChange={(e) => {
                  setOtpsDispatched(false);
                  setDevOtpHint(null);
                  setFormData({
                    ...formData,
                    email: e.target.value,
                    emailOtp: '',
                    emailVerified: false,
                  });
                }}
                placeholder="e.g. kavita@greenleafextracts.in"
                className="pl-9 text-sm font-medium"
              />
            </div>
          </div>

          {/* Mobile */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Signatory Mobile Number <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Smartphone className="absolute left-3 top-2.5 size-4 text-slate-400" />
              <Input
                required
                value={formData.mobile}
                onChange={(e) => {
                  setOtpsDispatched(false);
                  setDevOtpHint(null);
                  setFormData({
                    ...formData,
                    mobile: e.target.value,
                    mobileOtp: '',
                    mobileVerified: false,
                  });
                }}
                placeholder="e.g. +91 98450 12345"
                className="pl-9 text-sm font-medium"
              />
            </div>
          </div>

          {/* Password */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Create Password <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-2.5 size-4 text-slate-400" />
              <Input
                required
                type={showPassword ? 'text' : 'password'}
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                placeholder="Min. 8 characters"
                className="pl-9 pr-9 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>

          {/* Confirm Password */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Confirm Password <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-2.5 size-4 text-slate-400" />
              <Input
                required
                type={showPassword ? 'text' : 'password'}
                value={formData.confirmPassword}
                onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                placeholder="Re-type password"
                className="pl-9 text-sm"
              />
            </div>
          </div>
        </div>

        {/* In-Place Dual OTP Verification Block */}
        <div className="rounded-2xl border border-primary-200/80 bg-primary-50/50 p-4 sm:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary-700" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                Signatory Identity Verification
              </h3>
            </div>
            {!otpsDispatched ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={sendingOtps}
                onClick={handleSendDualOtps}
                className="text-xs bg-white text-primary-700 border-primary-300 hover:bg-primary-50 shadow-2xs h-7"
              >
                {sendingOtps ? 'Sending...' : 'Send Verification OTPs'}
              </Button>
            ) : (
              <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                <CheckCircle2 className="size-3.5" /> Codes Dispatched
              </span>
            )}
          </div>

          {otpsDispatched ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl bg-white p-3 border border-slate-200">
                  <div className="flex items-center justify-between mb-1.5 text-xs font-bold text-slate-700">
                    <span className="flex items-center gap-1.5">
                      <Mail className="size-3.5 text-primary-600" /> Email OTP
                    </span>
                    {formData.emailVerified && (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                        ✓ Verified
                      </span>
                    )}
                  </div>
                  <Input
                    value={formData.emailOtp}
                    disabled={formData.emailVerified}
                    maxLength={6}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        emailOtp: e.target.value.replace(/\D/g, ''),
                        emailVerified: false,
                      })
                    }
                    placeholder="Enter 4-digit Email OTP"
                    className="text-xs font-mono"
                  />
                </div>

                <div className="rounded-xl bg-white p-3 border border-slate-200">
                  <div className="flex items-center justify-between mb-1.5 text-xs font-bold text-slate-700">
                    <span className="flex items-center gap-1.5">
                      <Smartphone className="size-3.5 text-primary-600" /> Mobile SMS OTP
                    </span>
                    {formData.mobileVerified && (
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                        ✓ Verified
                      </span>
                    )}
                  </div>
                  <Input
                    value={formData.mobileOtp}
                    disabled={formData.mobileVerified}
                    maxLength={6}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        mobileOtp: e.target.value.replace(/\D/g, ''),
                        mobileVerified: false,
                      })
                    }
                    placeholder="Enter 4-digit Mobile OTP"
                    className="text-xs font-mono"
                  />
                </div>
              </div>

              {devOtpHint?.emailOtp && devOtpHint?.mobileOtp && (!formData.emailVerified || !formData.mobileVerified) && (
                <p className="text-[11px] font-mono text-primary-800 bg-white/90 border border-primary-200 rounded-lg px-2.5 py-1.5">
                  Dev OTP Codes — Email: <strong>{devOtpHint.emailOtp}</strong> · Mobile:{' '}
                  <strong>{devOtpHint.mobileOtp}</strong>
                </p>
              )}

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={sendingOtps}
                  onClick={handleSendDualOtps}
                  className="text-xs text-primary-700 font-semibold hover:underline disabled:opacity-50"
                >
                  Resend codes
                </button>
                {(!formData.emailVerified || !formData.mobileVerified) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={verifyingOtps}
                    onClick={() => void verifyDualOtpsStrict()}
                    className="text-xs h-7 font-bold"
                  >
                    <UserCheck className="size-3.5 mr-1" />
                    {verifyingOtps ? 'Verifying...' : 'Verify OTPs'}
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-600">
              Click &quot;Send Verification OTPs&quot; or &quot;Fill Sample Data&quot; to verify your business email and mobile in seconds.
            </p>
          )}
        </div>

        {/* Terms acceptance */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
          <label className="flex items-start gap-3 cursor-pointer">
            <Checkbox
              checked={formData.acceptTerms}
              onChange={(e) => setFormData({ ...formData, acceptTerms: e.target.checked })}
              className="mt-0.5"
            />
            <span className="text-xs text-slate-600 leading-relaxed">
              I certify that I am an authorized signatory representing{' '}
              <strong className="text-slate-900">{formData.companyName || 'this corporate entity'}</strong>.
              I agree to the BITAINTEL Terms of Service and electronic verification protocols.
            </span>
          </label>
        </div>

        {/* Submit Button */}
        <div className="pt-2">
          <Button
            type="submit"
            disabled={isSubmitting}
            className="w-full bg-primary-600 hover:bg-primary-700 text-white font-bold py-3 text-sm shadow-md flex items-center justify-center gap-2"
          >
            {isSubmitting ? (
              <span>Creating Vendor Workspace...</span>
            ) : (
              <>
                <span>Create Vendor Account</span>
                <ArrowRight className="size-4" />
              </>
            )}
          </Button>
          <p className="text-center text-xs text-slate-500 mt-3">
            Already registered on BITAINTEL?{' '}
            <a href="/demo/login" className="font-bold text-primary-700 hover:underline">
              Sign in to your dashboard
            </a>
          </p>
        </div>
      </form>
    </Card>
  );
}
