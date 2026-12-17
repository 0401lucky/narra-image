import { NarraGlyph } from "@/components/ui/narra-glyph";

const marks = {
  expose: (
    <>
      <circle cx="12" cy="12" r="9.05" />
      <path d="M12 7.7 20.8 14.1M16.1 10.7 12.7 21M14.5 15.5H3.6M9.5 15.5 6.1 5.1M7.9 10.7l8.8-6.4" />
    </>
  ),
  reference: (
    <>
      <path d="M13 4.5H5.6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h12.8a2 2 0 0 0 2-2v-6" />
      <path d="m4 16 4.2-4.2a1.2 1.2 0 0 1 1.7 0l2.6 2.6 1.7-1.7a1.2 1.2 0 0 1 1.7 0l4.3 4.3M18.5 2.8v6.4m-3.2-3.2h6.4" />
    </>
  ),
  history: (
    <>
      <path d="M6.4 3.7h10.9M9 18.7H5.3a1.8 1.8 0 0 1-1.8-1.8V8.8A1.8 1.8 0 0 1 5.3 7h12.4a1.8 1.8 0 0 1 1.8 1.8" />
      <circle cx="16.5" cy="15.8" r="4.8" />
      <path d="M16.5 13.3v2.5l1.6 1" />
    </>
  ),
  reuse: (
    <>
      <path d="m7.7 4-4 4 4 4M4 8h11.5a4.8 4.8 0 0 1 4.8 4.8M3.7 17.6h6.2m4.4 0h6" />
      <circle cx="12.1" cy="17.6" r="2.2" />
    </>
  ),
};

type StudioGlyphProps = { mark: keyof typeof marks; className?: string };

export function StudioGlyph({ mark, className }: StudioGlyphProps) {
  return <NarraGlyph className={className}>{marks[mark]}</NarraGlyph>;
}
