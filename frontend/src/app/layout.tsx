import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { LanguageProvider } from "@/lib/i18n";
import { ThemeProvider, themeBootstrapScript } from "@/lib/theme";
import { DialogProvider } from "@/components/ui/dialog";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Amigo's PayRoll",
  description: "Payroll, attendance & reimbursements for Indian SMBs",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover" as const,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      // suppressHydrationWarning because the bootstrap script below
      // adds/removes the `dark` class on <html> before React hydrates,
      // which would otherwise log a class-mismatch warning.
      suppressHydrationWarning
    >
      <head>
        {/* Apply theme class before React renders to avoid a
            light-to-dark flash on initial paint. */}
        <script
          dangerouslySetInnerHTML={{ __html: themeBootstrapScript }}
        />
      </head>
      <body className="min-h-full bg-slate-50 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
        <ThemeProvider>
          <LanguageProvider>
            <AuthProvider>
              <DialogProvider>{children}</DialogProvider>
            </AuthProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
