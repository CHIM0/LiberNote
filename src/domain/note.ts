import { z } from 'zod';

export const noteStyles = ['default', 'blue', 'yellow', 'green'] as const;

export const pageRefSchema = z
  .object({
    url: z.url(),
    hostname: z.string().min(1),
    pathname: z.string().startsWith('/'),
  })
  .strict();

export const textPointSchema = z
  .object({
    selector: z.string().min(1),
    textNodeIndex: z.int().nonnegative(),
    offset: z.int().nonnegative(),
  })
  .strict();

export const noteAnchorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('element'), selector: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('range'),
      start: textPointSchema,
      end: textPointSchema,
      quote: z.string().min(1),
    })
    .strict(),
]);

export const noteSchema = z
  .object({
    id: z.string().min(1),
    page: pageRefSchema,
    anchor: noteAnchorSchema,
    style: z.enum(noteStyles),
    comment: z.string(),
    screenshot: z.string().optional(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .strict();

export const noteDraftSchema = noteSchema.omit({ id: true, createdAt: true, updatedAt: true });
export const notePatchSchema = noteSchema
  .pick({ style: true, comment: true, screenshot: true })
  .partial()
  .strict();

export type NoteStyle = (typeof noteStyles)[number];
export type PageRef = z.infer<typeof pageRefSchema>;
export type TextPoint = z.infer<typeof textPointSchema>;
export type NoteAnchor = z.infer<typeof noteAnchorSchema>;
export type Note = z.infer<typeof noteSchema>;
export type NoteDraft = z.infer<typeof noteDraftSchema>;
export type NotePatch = z.infer<typeof notePatchSchema>;

export type NoteFilter = {
  hostname?: string;
  pathname?: string;
};

export function pageRefFromLocation(location: Location): PageRef {
  return pageRefSchema.parse({
    url: location.href,
    hostname: location.hostname,
    pathname: location.pathname || '/',
  });
}
