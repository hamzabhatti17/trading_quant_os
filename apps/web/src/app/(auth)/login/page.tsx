'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth.store';
import { ApiError, post } from '@/lib/api';
import { UserRole } from '@quant-os/shared-types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface LoginResponse {
  access_token: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
  };
}

export default function LoginPage() {
  const router = useRouter();
  const { setAuth } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** null until the server asks for a code. */
  const [code, setCode] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) {
      toast.error('Required fields', { description: 'Please enter both email and password.' });
      return;
    }

    setIsLoading(true);
    try {
      const data = await post<LoginResponse>('/auth/login', {
        email: email.trim(),
        password,
        ...(code !== null && { code: code.trim() }),
      });

      setAuth(
        {
          id: data.user.id,
          name: data.user.name,
          email: data.user.email,
          role: data.user.role as UserRole,
        },
        data.access_token
      );
      
      toast.success('Welcome back!', { description: `Logged in as ${data.user.name}` });
      router.replace('/');
    } catch (err: any) {
      if (err instanceof ApiError && err.code === 'TOTP_REQUIRED') {
        setCode('');
        return;
      }
      toast.error('Authentication Failed', {
        description: err.message || 'Invalid email or password. Please try again.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md p-4">
      <div className="text-center mb-8 select-none">
        <span className="text-accent-blue font-mono font-black text-3xl tracking-widest">
          QUANT OS
        </span>
        <p className="text-xs text-text-secondary uppercase tracking-wider mt-2 font-medium">
          Trading Intelligence System
        </p>
      </div>

      <Card className="border-border-default bg-bg-surface shadow-2xl">
        <CardHeader className="space-y-1">
          <CardTitle className="text-xl font-bold text-text-primary text-center">Sign In</CardTitle>
          <CardDescription className="text-center text-text-secondary text-xs">
            Enter your credentials to access your trading dashboard
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email" className="text-xs font-semibold text-text-secondary">
                Email Address
              </Label>
              <Input
                id="email"
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                className="bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 focus-visible:ring-accent-blue"
                autoComplete="email"
                required
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between items-center">
                <Label htmlFor="password" className="text-xs font-semibold text-text-secondary">
                  Password
                </Label>
              </div>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                className="bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 focus-visible:ring-accent-blue"
                autoComplete="current-password"
                required
              />
            </div>
            {code !== null && (
              <div className="space-y-1.5">
                <Label htmlFor="code" className="text-xs font-semibold text-text-secondary">
                  Code from your authenticator app
                </Label>
                <Input
                  id="code"
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  disabled={isLoading}
                  className="bg-bg-elevated border-border-default text-text-primary focus-visible:ring-accent-blue"
                />
              </div>
            )}
            <Button
              type="submit"
              disabled={isLoading}
              className="w-full bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold shadow-md shadow-accent-blue/15 mt-2"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Signing In...
                </>
              ) : (
                'Sign In'
              )}
            </Button>
          </form>
        </CardContent>
        <CardFooter className="flex flex-col space-y-2 border-t border-border-default/40 pt-4">
          <p className="text-xs text-text-secondary text-center">
            Don't have an account?{' '}
            <Link href="/signup" className="text-accent-blue hover:underline font-bold transition-all">
              Sign Up
            </Link>
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}
