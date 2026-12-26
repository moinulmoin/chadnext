"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm } from "react-hook-form"
import { toast } from "sonner"

import { AppMark } from "@/components/shared/app-mark"
import { Notice, Tile } from "@/components/shared/page"
import { ThemeToggle } from "@/components/shared/theme-toggle"
import { Button } from "@/components/ui/button"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { siteConfig } from "@/config/site"
import { authClient } from "@/lib/auth-client"

type EmailFormValues = {
  email: string
}

type OtpFormValues = {
  otp: string
}

export type SignInOptions = {
  email: "email" | "terminal" | "off"
  github: boolean
}

export function LoginForm({
  options,
  next,
}: {
  options: SignInOptions | null
  /** Where to go once signed in: a path in this app. */
  next: string
}) {
  const [isGithubPending, setIsGithubPending] = useState(false)
  const [isOtpPending, setIsOtpPending] = useState(false)
  const [isVerifyPending, setIsVerifyPending] = useState(false)
  const [emailForOtp, setEmailForOtp] = useState("")
  const router = useRouter()

  const emailForm = useForm<EmailFormValues>({
    defaultValues: {
      email: "",
    },
  })

  const otpForm = useForm<OtpFormValues>({
    defaultValues: {
      otp: "",
    },
  })

  const onGithubLogin = async () => {
    setIsGithubPending(true)
    try {
      await authClient.signIn.social({
        provider: "github",
        callbackURL: next,
      })
    } catch {
      toast.error("GitHub could not be opened")
    } finally {
      setIsGithubPending(false)
    }
  }

  const onSendOtp = async ({ email }: EmailFormValues) => {
    setIsOtpPending(true)
    try {
      const { error } = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: "sign-in",
      })

      if (error) {
        toast.error(error.message ?? "The code could not be sent")
        return
      }

      setEmailForOtp(email)
    } catch {
      toast.error("The code could not be sent")
    } finally {
      setIsOtpPending(false)
    }
  }

  const onVerifyOtp = async ({ otp }: OtpFormValues) => {
    setIsVerifyPending(true)
    try {
      const { error } = await authClient.signIn.emailOtp({
        email: emailForOtp,
        otp,
      })

      if (error) {
        toast.error(error.message ?? "That code is not right")
        return
      }

      router.push(next)
      router.refresh()
    } catch {
      toast.error("The code could not be checked")
    } finally {
      setIsVerifyPending(false)
    }
  }

  const canUseEmail = options !== null && options.email !== "off"

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center gap-6 bg-desk px-4 py-16">
      <div className="absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <Link href="/" aria-label={`${siteConfig.name} home page`} className="rounded-xl">
        <AppMark className="size-12 text-2xl" />
      </Link>

      <Tile className="w-full max-w-md space-y-6 sm:p-8">
        {emailForOtp ? (
          <>
            <div>
              <h1 className="text-3xl font-semibold">Enter your code</h1>
              <p className="mt-2 text-muted-foreground wrap-anywhere">
                {options?.email === "terminal" ? (
                  <>
                    Email is not set up here. The code for {emailForOtp} is in the
                    terminal running <code className="font-mono text-[0.85em]">pnpm dev</code>.
                  </>
                ) : (
                  <>We sent six digits to {emailForOtp}.</>
                )}
              </p>
            </div>
            <Form {...otpForm}>
              <form onSubmit={otpForm.handleSubmit(onVerifyOtp)} className="space-y-4">
                <FormField
                  control={otpForm.control}
                  name="otp"
                  rules={{
                    required: "Enter the code",
                    minLength: { value: 6, message: "The code has 6 digits" },
                    maxLength: { value: 6, message: "The code has 6 digits" },
                  }}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>6-digit code</FormLabel>
                      <FormControl>
                        <Input
                          autoFocus
                          inputMode="numeric"
                          pattern="[0-9]*"
                          autoComplete="one-time-code"
                          maxLength={6}
                          className="h-12 font-mono text-xl tracking-[0.3em] md:text-xl"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button type="submit" className="h-11 w-full text-base" disabled={isVerifyPending}>
                  {isVerifyPending ? "Signing in…" : "Sign in"}
                </Button>
              </form>
            </Form>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <button
                type="button"
                className="py-1 underline underline-offset-4"
                disabled={isOtpPending}
                onClick={() => onSendOtp({ email: emailForOtp })}
              >
                {isOtpPending ? "Sending…" : "Send a new code"}
              </button>
              <button
                type="button"
                className="py-1 underline underline-offset-4"
                onClick={() => {
                  setEmailForOtp("")
                  otpForm.reset()
                }}
              >
                Use another email
              </button>
            </div>
          </>
        ) : (
          <>
            <div>
              <h1 className="text-3xl font-semibold">Sign in</h1>
              <p className="mt-2 text-muted-foreground">
                New here? This creates your account too.
              </p>
            </div>
            {!options && (
              <Notice>
                The backend is not reachable. Start it with{" "}
                <code className="font-mono text-[0.85em]">pnpm dev</code>, then reload.
              </Notice>
            )}
            {options?.email === "off" && (
              <Notice>Email is not configured, so email sign-in is unavailable.</Notice>
            )}
            <Form {...emailForm}>
              <form onSubmit={emailForm.handleSubmit(onSendOtp)} className="space-y-4">
                <FormField
                  control={emailForm.control}
                  name="email"
                  rules={{
                    required: "Enter your email",
                    pattern: {
                      value: /^\S+@\S+\.\S+$/,
                      message: "This does not look like an email address",
                    },
                  }}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Email</FormLabel>
                      <FormControl>
                        <Input
                          type="email"
                          placeholder="you@example.com"
                          autoComplete="email"
                          className="h-11 md:text-base"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button
                  type="submit"
                  className="h-11 w-full text-base"
                  disabled={isOtpPending || !canUseEmail}
                >
                  {isOtpPending ? "Sending…" : "Send me a code"}
                </Button>
              </form>
            </Form>
            {options?.github && (
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full text-base"
                onClick={onGithubLogin}
                disabled={isGithubPending}
              >
                {isGithubPending ? "Opening GitHub…" : "Continue with GitHub"}
              </Button>
            )}
          </>
        )}
      </Tile>
    </main>
  )
}
