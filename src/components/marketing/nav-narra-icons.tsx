import { ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import { NarraGlyph } from "@/components/ui/narra-glyph";

type NavNarraIconProps = { href: string; className?: string };

export function NavNarraIcon({ href, className }: NavNarraIconProps) {
  const glyphProps = { className, "aria-hidden": true, focusable: false } as const;

  switch (href) {
    case "/":
      return (
        <NarraGlyph {...glyphProps}>
          <path d="m2.8 10.8 8-7.1a1.8 1.8 0 0 1 2.4 0l8 7.1M5.1 9v10.1c0 .8.6 1.4 1.4 1.4h3.1v-4.7a2.4 2.4 0 0 1 4.8 0v4.7h3.1c.8 0 1.4-.6 1.4-1.4V9" />
        </NarraGlyph>
      );
    case "/create":
      return (
        <NarraGlyph {...glyphProps}>
          <path d="m3.5 20.5 2.2-8.8 8.1-5.2 3.7-3.7 3.7 3.7-3.7 3.7-5.2 8.1-8.8 2.2Zm10.3-14 3.7 3.7m-13.8 10 6.6-6.6" />
          <circle cx="11.2" cy="12.8" r="1.45" fill="currentColor" stroke="none" />
        </NarraGlyph>
      );
    case "/prompts":
      return (
        <NarraGlyph {...glyphProps}>
          <path d="M12 6.2C8.8 4.4 5.8 4.2 2.9 5v13.3c3.3-.7 6.2-.4 9.1 1.5 2.9-1.9 5.8-2.2 9.1-1.5V5c-2.9-.8-5.9-.6-9.1 1.2Zm0 0v13.3" />
          <path d="M15.3 5v5.5l1.6-1.3 1.6 1.1V4.6" />
        </NarraGlyph>
      );
    case "/video":
      return (
        <NarraGlyph {...glyphProps}>
          <path d="m3.3 6.3 16-3.6.9 3.8-16 3.6-.9-3.8ZM8.4 5.2l2.4 3.3m3-4.6 2.4 3.3M4.2 10.1H21v8.7a1.7 1.7 0 0 1-1.7 1.7H5.9a1.7 1.7 0 0 1-1.7-1.7v-8.7Z" />
          <path d="m11 12.6 4.3 2.7L11 18Z" fill="currentColor" stroke="none" />
        </NarraGlyph>
      );
    case "/works":
      return (
        <NarraGlyph {...glyphProps}>
          <rect x="3" y="4" width="15" height="13" rx="1.8" />
          <path d="m3.7 15.6 4.8-4.9 3 2.7 2.7-2.5 3.4 3.2M7 20.4h12.1a2.1 2.1 0 0 0 2.1-2.1V8.1" />
          <circle cx="13.3" cy="8" r="1.15" fill="currentColor" stroke="none" />
        </NarraGlyph>
      );
    case "/api-keys":
      return <KeyRound {...glyphProps} />;
    case "/admin":
      return <ShieldCheck {...glyphProps} />;
    default:
      return <ArrowRight {...glyphProps} />;
  }
}
