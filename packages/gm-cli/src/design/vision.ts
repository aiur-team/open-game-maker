import { z } from 'zod';

const part = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  kind: z.enum(['panel', 'board', 'button', 'text', 'image']),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  text: z.string().max(500).optional(),
  fontSize: z.number().positive().max(1000).optional(),
  fontWeight: z.number().int().min(100).max(900).optional(),
  borderRadius: z.number().nonnegative().max(1000).optional(),
  borderColor: z
    .string()
    .regex(/^#[a-fA-F0-9]{6}$/)
    .optional(),
  borderWidth: z.number().nonnegative().max(100).optional(),
  assetDescription: z.string().min(1).max(200).optional(),
});
const response = z.object({
  parts: z.array(part).min(1).max(100),
  paletteRoles: z.array(z.string().min(1).max(80)),
  background: z.string().regex(/^#[a-fA-F0-9]{6}$/),
});

export function parseVision(answer: string, width: number, height: number, colorCount: number) {
  // The look broker may add prose around the answer; prefer a fenced JSON block.
  const json = (answer.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/)?.[1] ?? answer.match(/\{[\s\S]*\}/)?.[0])?.trim();
  if (!json) throw new Error('design spec: vision response contains no JSON');
  const measured = response.parse(JSON.parse(json));
  if (
    measured.paletteRoles.length !== colorCount ||
    new Set(measured.parts.map((p) => p.name)).size !== measured.parts.length ||
    measured.parts.some(
      (p) =>
        p.x + p.width > width ||
        p.y + p.height > height ||
        (p.kind === 'text' && (p.fontSize === undefined || p.fontWeight === undefined)) ||
        (p.kind === 'image' && p.assetDescription === undefined),
    )
  )
    throw new Error('design spec: invalid parts, text measurements, asset descriptions, or palette roles');
  return measured;
}
