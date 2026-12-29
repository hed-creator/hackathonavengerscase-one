import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata:Metadata={
  title:"MK Family — MK Table · AI restaurant concierge",
  description:"Один помощник для восьми ресторанов MK Family: меню, подбор по бюджету и демонстрационное оформление заявки.",
  metadataBase:new URL(process.env.NEXT_PUBLIC_APP_URL||"https://example.com"),
  robots:{index:true,follow:true}
};
export default function RootLayout({children}:{children:ReactNode}) {
  return <html lang="ru"><body>{children}</body></html>;
}
