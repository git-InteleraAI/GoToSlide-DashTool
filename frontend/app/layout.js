import { Inter } from "next/font/google";
import "./globals.css";
import PremiumBackground from "@/components/PremiumBackground";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata = { title: "GoToSlide", description: "Task assignment dashboard" };

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={inter.variable}>
      <body className="relative min-h-screen overflow-x-hidden">
        <PremiumBackground />
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}