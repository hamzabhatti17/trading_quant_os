'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth.store';
import { post } from '@/lib/api';
import { UserRole } from '@quant-os/shared-types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface RegisterResponse {
  access_token: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
  };
}

export default function SignupPage() {
  const router = useRouter();
  const { setAuth } = useAuthStore();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !password.trim()) {
      toast.error('Required fields', { description: 'Please fill in all the required fields.' });
      return;
    }

    if (password.length < 6) {
      toast.error('Password too short', { description: 'Password must be at least 6 characters long.' });
      return;
    }

    if (password !== confirmPassword) {
      toast.error('Passwords mismatch', { description: 'Password and Confirm Password do not match.' });
      return;
    }

    setIsLoading(true);
    try {
      const data = await post<RegisterResponse>('/auth/register', {
        name: name.trim(),
        email: email.trim(),
        password,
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
      
      toast.success('Registration successful!', { description: `Welcome to Quant OS, ${data.user.name}` });
      router.replace('/');
    } catch (err: any) {
      toast.error('Registration Failed', {
        description: err.message || 'Could not register user. Email might already be taken.',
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
          <CardTitle className="text-xl font-bold text-text-primary text-center">Create Account</CardTitle>
          <CardDescription className="text-center text-text-secondary text-xs">
            Sign up to access real-time trading signals and alerts
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="name" className="text-xs font-semibold text-text-secondary">
                Full Name
              </Label>
              <Input
                id="name"
                type="text"
                placeholder="John Doe"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isLoading}
                className="bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 focus-visible:ring-accent-blue"
                required
              />
            </div>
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
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password" className="text-xs font-semibold text-text-secondary">
                Password
              </Label>
              <Input
                id="password"
                type="password"
                placeholder="Min. 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                className="bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 focus-visible:ring-accent-blue"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword" className="text-xs font-semibold text-text-secondary">
                Confirm Password
              </Label>
              <Input
                id="confirmPassword"
                type="password"
                placeholder="••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={isLoading}
                className="bg-bg-elevated border-border-default text-text-primary placeholder:text-text-secondary/40 focus-visible:ring-accent-blue"
                required
              />
            </div>
            <Button
              type="submit"
              disabled={isLoading}
              className="w-full bg-accent-blue hover:bg-accent-blue/90 text-bg-base font-bold shadow-md shadow-accent-blue/15 mt-2"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Creating Account...
                </>
              ) : (
                'Sign Up'
              )}
            </Button>
          </form>
        </CardContent>
        <CardFooter className="flex flex-col space-y-2 border-t border-border-default/40 pt-4">
          <p className="text-xs text-text-secondary text-center">
            Already have an account?{' '}
            <Link href="/login" className="text-accent-blue hover:underline font-bold transition-all">
              Sign In
            </Link>
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}
