import { z } from 'zod';
import { noteSchema, type Note } from './note';

export const backupSchema = z
  .object({
    format: z.literal('libernote-backup'),
    version: z.literal(1),
    exportedAt: z.iso.datetime(),
    notes: z.array(noteSchema),
  })
  .strict()
  .superRefine((backup, context) => {
    const ids = new Set<string>();
    backup.notes.forEach((note, index) => {
      if (ids.has(note.id)) {
        context.addIssue({
          code: 'custom',
          message: `Duplicate note id: ${note.id}`,
          path: ['notes', index, 'id'],
        });
      }
      ids.add(note.id);
    });
  });

export type BackupV1 = z.infer<typeof backupSchema>;

export function createBackup(notes: Note[], now = new Date()): BackupV1 {
  return backupSchema.parse({
    format: 'libernote-backup',
    version: 1,
    exportedAt: now.toISOString(),
    notes,
  });
}

export function parseBackup(input: unknown): BackupV1 {
  return backupSchema.parse(input);
}
