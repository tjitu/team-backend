import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { TeamRole } from '@prisma/client';
import { TeamAccessService } from '../team-access/team-access.service';
import { REVENUE_DATA_SOURCE, RevenueDataSource } from './revenue-data-source';
import { ArticleInput, DiscountInput, HiringApplicationInput, JITU_MANAGEMENT_DATA_SOURCE, JituManagementDataSource, ManagedUserInput, PackageInput, TryoutInput, VoucherInput } from './jitu-management.data-source';
import { VercelAnalyticsService } from './vercel-analytics.service';
import { AffiliateReferralService } from '../affiliate/affiliate-referral.service';

@Injectable()
export class ControlCenterService {
  constructor(
    private readonly teamAccess: TeamAccessService,
    @Inject(REVENUE_DATA_SOURCE) private readonly revenue: RevenueDataSource,
    @Inject(JITU_MANAGEMENT_DATA_SOURCE) private readonly jituManagement: JituManagementDataSource,
    private readonly vercelAnalytics: VercelAnalyticsService,
    private readonly affiliates: AffiliateReferralService,
  ) {}

  async getOverview(userId: string) {
    // Allow any active team member to view the Overview analytics dashboard
    await this.teamAccess.getActiveMember(userId);
    if (!this.jituManagement.getOverview) {
      return null;
    }
    return this.jituManagement.getOverview();
  }

  async getVercelStatus(userId: string) {
    await this.teamAccess.getActiveMember(userId);
    return this.vercelAnalytics.getConfigStatus();
  }

  async updateVercelConfig(userId: string, input: { token?: string; projectId?: string; teamId?: string }) {
    await this.requireAdministrator(userId);
    const result = await this.vercelAnalytics.testAndSaveCredentials(input);
    this.jituManagement.invalidateOverview?.();
    return result;
  }

  async disconnectVercelConfig(userId: string) {
    await this.requireAdministrator(userId);
    const result = await this.vercelAnalytics.disconnectCredentials();
    this.jituManagement.invalidateOverview?.();
    return result;
  }

  async getRevenue(userId: string) {
    const member = await this.teamAccess.getActiveMember(userId);
    this.assertAdministrator(member.role);
    return this.revenue.getSummary();
  }

  async listTryouts(userId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.listTryouts();
  }

  async listTryoutParticipants(userId: string, id: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.listTryoutParticipants(id);
  }

  async resetTryoutParticipant(userId: string, id: string, attemptId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.resetTryoutParticipant(id, attemptId);
  }

  async createTryout(userId: string, input: TryoutInput & Required<Pick<TryoutInput, 'title' | 'solutionPrice' | 'scheduledStart' | 'scheduledEnd'>>) {
    const actor = await this.requireAdministrator(userId, input.growthConfig !== undefined);
    const start = new Date(input.scheduledStart).getTime();
    const end = new Date(input.scheduledEnd).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
      throw new BadRequestException('Tryout end time must be after its start time.');
    }
    return this.jituManagement.createTryout({ ...input, growthActorId: actor.id });
  }

  async updateTryout(userId: string, id: string, input: TryoutInput) {
    const actor = await this.requireAdministrator(userId, input.growthConfig !== undefined);
    const result = await this.jituManagement.updateTryout(id, { ...input, growthActorId: actor.id });
    if (!result) throw new NotFoundException('Tryout not found.');
    return result;
  }

  async deleteTryout(userId: string, id: string, force = false) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.deleteTryout(id, force);
    if (!result) throw new NotFoundException('Tryout not found.');
    this.jituManagement.invalidateOverview?.();
    return result;
  }

  async listPackages(userId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.listPackages();
  }

  async listUsers(userId: string, search = '') {
    await this.requireAdministrator(userId);
    return this.jituManagement.listUsers(search);
  }

  async updateUser(userId: string, targetUserId: string, input: ManagedUserInput) {
    const member = await this.requireAdministrator(userId);
    if (input.role !== undefined && member.role !== TeamRole.SYSTEM_OWNER) {
      throw new ForbiddenException('Only a System Owner can change a Jitu user role.');
    }
    const result = await this.jituManagement.updateUser(targetUserId, input);
    if (!result) throw new NotFoundException('User not found.');
    return result;
  }

  async deleteUser(userId: string, targetUserId: string) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.deleteUser(targetUserId);
    if (!result) throw new NotFoundException('User not found.');
    return result;
  }

  async listPayments(userId: string, status?: string, search?: string) {
    await this.requireAdministrator(userId);
    const [summary, payments] = await Promise.all([
      this.jituManagement.getPaymentsSummary(),
      this.jituManagement.listPayments(status, search),
    ]);
    return { summary, payments };
  }

  async getNotificationCounts(userId: string) {
    const member = await this.teamAccess.getActiveMember(userId);
    if (member.role !== 'SYSTEM_OWNER' && member.role !== 'SYSTEM_ADMIN') {
      return { pendingVerifications: 0, pendingHiring: 0 };
    }
    if (!this.jituManagement.getNotificationCounts) {
      return { pendingVerifications: 0, pendingHiring: 0 };
    }
    return this.jituManagement.getNotificationCounts();
  }

  async listHiringApplications(userId: string, search = '') {
    await this.requireAdministrator(userId);
    return this.jituManagement.listHiringApplications(search);
  }

  async updateHiringApplication(userId: string, applicationId: string, input: HiringApplicationInput) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.updateHiringApplication(applicationId, input);
    if (!result) throw new NotFoundException('Career application not found.');
    return result;
  }

  async createPackage(userId: string, input: PackageInput & Required<Pick<PackageInput, 'name' | 'tokenAmount' | 'price'>>) {
    await this.requireAdministrator(userId);
    return this.jituManagement.createPackage(input);
  }

  async updatePackage(userId: string, id: string, input: PackageInput) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.updatePackage(id, input);
    if (!result) throw new NotFoundException('Package not found.');
    return result;
  }

  async deletePackage(userId: string, id: string) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.deletePackage(id);
    if (!result) throw new NotFoundException('Package not found.');
    this.jituManagement.invalidateOverview?.();
    return result;
  }

  async listDiscounts(userId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.listDiscounts();
  }

  async createDiscount(userId: string, input: DiscountInput, userMeta?: { name?: string; email?: string }) {
    await this.requireAdministrator(userId);
    const start = new Date(input.startDate).getTime();
    const end = new Date(input.endDate).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
      throw new BadRequestException('Discount end date must be after its start date.');
    }
    return this.jituManagement.createDiscount({
      ...input,
      issuedByUserId: input.issuedByUserId || userId,
      issuedByName: input.issuedByName || userMeta?.name || 'Admin',
      issuedByEmail: input.issuedByEmail || userMeta?.email,
    });
  }

  async updateDiscount(userId: string, id: string, input: Partial<DiscountInput>) {
    await this.requireAdministrator(userId);
    if (input.startDate && input.endDate) {
      const start = new Date(input.startDate).getTime();
      const end = new Date(input.endDate).getTime();
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
        throw new BadRequestException('Discount end date must be after its start date.');
      }
    }
    const result = await this.jituManagement.updateDiscount(id, input);
    if (!result) throw new NotFoundException('Discount not found.');
    return result;
  }

  async deleteDiscount(userId: string, id: string) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.deleteDiscount(id);
    if (!result) throw new NotFoundException('Discount not found.');
    return result;
  }

  async listVouchers(userId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.listVouchers();
  }

  async createVoucher(userId: string, input: VoucherInput, userMeta?: { name?: string; email?: string }) {
    const actor = await this.requireAdministrator(userId);
    await this.affiliates.validate(input.affiliateId);
    return this.jituManagement.createVoucher({
      ...input,
      affiliateAssignedBy: actor.id,
      issuedByUserId: input.issuedByUserId || userId,
      issuedByName: input.issuedByName || userMeta?.name || 'Admin',
      issuedByEmail: input.issuedByEmail || userMeta?.email,
    });
  }

  async updateVoucher(userId: string, id: string, input: Partial<VoucherInput>) {
    const actor = await this.requireAdministrator(userId);
    await this.affiliates.validate(input.affiliateId);
    const result = await this.jituManagement.updateVoucher(id, { ...input, affiliateAssignedBy: actor.id });
    if (!result) throw new NotFoundException('Voucher not found.');
    return result;
  }

  async deleteVoucher(userId: string, id: string) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.deleteVoucher(id);
    if (!result) throw new NotFoundException('Voucher not found.');
    return result;
  }

  async listArticles(userId: string, search = '', status = '') {
    await this.requireAdministrator(userId);
    return this.jituManagement.listArticles(search, status);
  }

  async getArticle(userId: string, id: string) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.getArticle(id);
    if (!result) throw new NotFoundException('Article not found.');
    return result;
  }

  async createArticle(userId: string, input: ArticleInput) {
    await this.requireAdministrator(userId);
    return this.jituManagement.createArticle(input);
  }

  async updateArticle(userId: string, id: string, input: ArticleInput) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.updateArticle(id, input);
    if (!result) throw new NotFoundException('Article not found.');
    return result;
  }

  async deleteArticle(userId: string, id: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.deleteArticle(id);
  }

  async listTopics(userId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.listTopics();
  }

  async createTopic(userId: string, input: any) {
    await this.requireAdministrator(userId);
    return this.jituManagement.createTopic(input);
  }

  async updateTopic(userId: string, id: string, input: any) {
    await this.requireAdministrator(userId);
    return this.jituManagement.updateTopic(id, input);
  }

  async deleteTopic(userId: string, id: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.deleteTopic(id);
  }

  async createSubtopic(userId: string, input: any) {
    await this.requireAdministrator(userId);
    return this.jituManagement.createSubtopic(input);
  }

  async updateSubtopic(userId: string, id: string, input: any) {
    await this.requireAdministrator(userId);
    return this.jituManagement.updateSubtopic(id, input);
  }

  async deleteSubtopic(userId: string, id: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.deleteSubtopic(id);
  }

  async removeQuestionBatch(userId: string, name: string, target: string, tryoutId?: string) {
    await this.requireAdministrator(userId);
    if (typeof name !== 'string' || !name.trim() ||
        !['FOR_PRACTICE', 'FOR_TRYOUT', 'DRAFT'].includes(target) ||
        (target === 'FOR_TRYOUT' && (typeof tryoutId !== 'string' || !tryoutId.trim()))) {
      throw new BadRequestException('Nama dan tujuan batch wajib diisi.');
    }
    return this.jituManagement.removeQuestionBatch(name.trim(), target, tryoutId);
  }

  async listQuestionBatches(userId: string) {
    await this.requireAdministrator(userId);
    if (!this.jituManagement.listQuestionBatches) {
      return [];
    }
    return this.jituManagement.listQuestionBatches();
  }

  async listQuestions(
    userId: string,
    search = '',
    subtest = '',
    target = '',
    status = '',
    includeArsip = false,
    batch = '',
  ) {
    await this.requireAdministrator(userId);
    return this.jituManagement.listQuestions(search, subtest, target, status, includeArsip, batch);
  }

  async createQuestion(userId: string, input: any) {
    await this.requireAdministrator(userId);
    return this.jituManagement.createQuestion(input);
  }

  async updateQuestion(userId: string, id: string, input: any) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.updateQuestion(id, input);
    if (!result) throw new NotFoundException('Question not found.');
    return result;
  }

  async reviewQuestionWorkflow(userId: string, id: string, input: { action: string; revisionNotes?: string; restoreStatus?: string }) {
    const member = await this.requireAdministrator(userId);
    const actorLabel = this.getActorLabel(member, userId);
    const result = await this.jituManagement.reviewQuestionWorkflow(id, input, actorLabel);
    if (!result) throw new NotFoundException('Question not found.');
    return result;
  }

  async bulkUpdateQuestionStatus(
    userId: string,
    input: {
      questionIds: string[];
      status: 'DRAFT' | 'QC_SANDBOX' | 'NEEDS_REVISION' | 'READY' | 'RETIRED';
      revisionNotes?: string;
    },
  ) {
    const member = await this.requireAdministrator(userId);
    const actorLabel = this.getActorLabel(member, userId);
    return this.jituManagement.bulkUpdateQuestionStatus(input, actorLabel);
  }

  async createSandboxPreviewSession(userId: string, questionId?: string, tryoutId?: string) {
    const member = await this.requireAdministrator(userId);
    const actorLabel = this.getActorLabel(member, userId);
    if (!this.jituManagement.createSandboxPreviewSession) {
      throw new NotFoundException('Sandbox preview is unavailable.');
    }
    return this.jituManagement.createSandboxPreviewSession(questionId, actorLabel, tryoutId);
  }

  async deleteQuestions(userId: string, questionIds: string[], tryoutId?: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.deleteQuestions(questionIds, tryoutId);
  }

  async deleteQuestion(userId: string, id: string) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.deleteQuestion(id);
    if (!result) throw new NotFoundException('Question not found.');
    return result;
  }

  async getPracticeWorkspace(userId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.getPracticeWorkspace();
  }

  async assignPracticeQuestions(userId: string, questionIds: string[], batch?: string) {
    const member = await this.requireAdministrator(userId);
    const actorLabel = this.getActorLabel(member, userId);
    return this.jituManagement.assignPracticeQuestions(questionIds, actorLabel, batch);
  }

  async unassignPracticeQuestion(userId: string, questionId: string) {
    await this.requireAdministrator(userId);
    return this.jituManagement.unassignPracticeQuestion(questionId);
  }

  async getTryoutWorkspace(userId: string, tryoutId: string) {
    await this.requireAdministrator(userId);
    if (!this.jituManagement.getTryoutWorkspace) {
      throw new NotFoundException('Tryout workspace is unavailable.');
    }
    return this.jituManagement.getTryoutWorkspace(tryoutId);
  }

  async assignTryoutQuestions(userId: string, tryoutId: string, input: { questionIds?: string[]; batch?: string }) {
    const member = await this.requireAdministrator(userId);
    const actorLabel = this.getActorLabel(member, userId);
    if (!this.jituManagement.assignTryoutQuestions) {
      throw new NotFoundException('Tryout assignment is unavailable.');
    }
    return this.jituManagement.assignTryoutQuestions(tryoutId, input, actorLabel);
  }

  async unassignTryoutQuestions(userId: string, tryoutId: string, input: { questionIds?: string[]; batch?: string }) {
    await this.requireAdministrator(userId);
    if (!this.jituManagement.unassignTryoutQuestions) {
      throw new NotFoundException('Tryout unassignment is unavailable.');
    }
    return this.jituManagement.unassignTryoutQuestions(tryoutId, input);
  }

  async unassignTryoutQuestion(userId: string, tryoutId: string, questionId: string) {
    await this.requireAdministrator(userId);
    if (!this.jituManagement.unassignTryoutQuestions) {
      throw new NotFoundException('Tryout unassignment is unavailable.');
    }
    return this.jituManagement.unassignTryoutQuestions(tryoutId, { questionIds: [questionId] });
  }

  async reviewTryoutWorkflow(
    userId: string,
    tryoutId: string,
    input: { action: string; revisionNotes?: string },
  ) {
    const member = await this.requireAdministrator(userId);
    const actorLabel = this.getActorLabel(member, userId);
    if (!this.jituManagement.reviewTryoutWorkflow) {
      throw new NotFoundException('Tryout workflow is unavailable.');
    }
    const result = await this.jituManagement.reviewTryoutWorkflow(tryoutId, input, actorLabel);
    if (!result) throw new NotFoundException('Tryout not found.');
    return result;
  }

  async updateTryoutSubtests(
    userId: string,
    tryoutId: string,
    subtests: Array<{ code?: string; id?: string; durationMinutes: number; targetQuestionCount?: number }>,
    breakSeconds?: number,
  ) {
    await this.requireAdministrator(userId);
    if (!this.jituManagement.updateTryoutSubtests) {
      throw new NotFoundException('Subtest update is unavailable.');
    }
    return this.jituManagement.updateTryoutSubtests(tryoutId, subtests, breakSeconds);
  }

  async listSoalAsliPackages(userId: string, year = '', subtest = '', search = '') {
    await this.requireAdministrator(userId);
    return this.jituManagement.listSoalAsliPackages(year, subtest, search);
  }

  async getSoalAsliPackageDetail(userId: string, id: string) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.getSoalAsliPackageDetail(id);
    if (!result) throw new NotFoundException('Arsip Soal package not found.');
    return result;
  }

  async updateSoalAsliPackage(userId: string, id: string, input: { isActive?: boolean; title?: string; durationMinutes?: number }) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.updateSoalAsliPackage(id, input);
    if (!result) throw new NotFoundException('Arsip Soal package not found.');
    return result;
  }

  async updateSoalAsliQuestionSolution(userId: string, id: string, input: any) {
    await this.requireAdministrator(userId);
    const result = await this.jituManagement.updateSoalAsliQuestionSolution(id, input);
    if (!result) throw new NotFoundException('Soal arsip tidak ditemukan.');
    return result;
  }

  private getActorLabel(member: Record<string, unknown>, fallback: string): string {
    if (typeof member.name === 'string' && member.name.trim()) return member.name.trim();
    if (typeof member.email === 'string' && member.email.trim()) return member.email.trim();
    return fallback;
  }

  private async requireAdministrator(userId: string, fresh = false) {
    const member = await this.teamAccess.getActiveMember(userId, undefined, fresh);
    this.assertAdministrator(member.role);
    return member;
  }

  private assertAdministrator(role: TeamRole) {
    if (role !== TeamRole.SYSTEM_OWNER && role !== TeamRole.SYSTEM_ADMIN) {
      throw new ForbiddenException('System administrator access is required.');
    }
  }
}
