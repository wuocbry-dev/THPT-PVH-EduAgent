import type { PrismaService } from '../src/infrastructure/database/prisma.service.js';

// Bỏ các quy chế test đã thêm (chỉ giữ quy chế mặc định do migration tạo), kèm tham số thêm của chúng.
export async function clearAdjustedPolicies(prisma: PrismaService): Promise<void> {
  const first = await prisma.gradingPolicy.findFirstOrThrow({ orderBy: { id: 'asc' }, select: { id: true } });
  const extra = await prisma.gradingPolicy.findMany({ where: { id: { not: first.id } }, select: { id: true } });
  await prisma.systemSetting.deleteMany({ where: { key: { in: extra.map((p) => `scores.policy.${p.id}`) } } });
  await prisma.gradingPolicy.deleteMany({ where: { id: { in: extra.map((p) => p.id) } } });
}
