import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: {
    default: "HelpDesk Pro — Multi-Tenant Customer Support Platform",
    template: "%s | HelpDesk Pro",
  },
  description:
    "Help Scout & FreeScout inspired multi-mailbox, multi-tenant customer support platform with Google Workspace OAuth, Knowledge Base, Workflows, SLAs, and Analytics.",
  icons: {
    icon: "/images/helpdesk-logo-light.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}

