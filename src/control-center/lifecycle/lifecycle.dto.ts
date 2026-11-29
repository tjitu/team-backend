import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

export class PrizeTierDto {
  @IsInt() @Min(1) @Max(100) rank!: number;
  @IsInt() @Min(1) @Max(100_000_000) amount!: number;
}

/** Partial update of a tryout's lifecycle. `version` is required for optimistic concurrency. */
export class LifecycleUpdateDto {
  @IsInt() @Min(1) version!: number;
  @IsBoolean() @IsOptional() managed?: boolean;
  @IsBoolean() @IsOptional() freeEnabled?: boolean;
  @IsBoolean() @IsOptional() coinEnabled?: boolean;
  @IsBoolean() @IsOptional() premiumEnabled?: boolean;
  @IsBoolean() @IsOptional() fullyFree?: boolean;
  @IsInt() @Min(0) @Max(100) @IsOptional() leaderboardHighlightCount?: number;
  @IsDateString() @IsOptional() registrationOpensAt?: string | null;
  @IsDateString() @IsOptional() registrationClosesAt?: string | null;
  @IsDateString() @IsOptional() resultReleaseAt?: string | null;
  @IsString() @MaxLength(2048) @IsOptional() communityUrl?: string | null;
  @IsBoolean() @IsOptional() prizeEnabled?: boolean;
  @IsInt() @Min(1) @Max(100) @IsOptional() prizeWinnerCount?: number;
  @IsString() @MaxLength(80) @IsOptional() prizeType?: string;
  @IsString() @MaxLength(500) @IsOptional() prizeInfo?: string | null;
  @IsBoolean() @IsOptional() prizeClaimOpen?: boolean;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => PrizeTierDto) @IsOptional() prizeTiers?: PrizeTierDto[];
}

export class CampaignConfirmationDto { @IsBoolean() confirmed!: boolean; }
export class PublishResultsDto { @IsBoolean() @IsOptional() force?: boolean; }

export class MarkTransferredDto {
  @IsInt() @Min(1) version!: number;
  @IsNumber() @Min(1) @Max(1_000_000_000) @IsOptional() amount?: number;
  @IsDateString() @IsOptional() transferDate?: string;
  @IsString() @MaxLength(100) @IsOptional() reference?: string;
  @IsString() @MaxLength(2048) @IsOptional() receiptUrl?: string;
}
export class MarkFailedDto {
  @IsInt() @Min(1) version!: number;
  @IsString() @MaxLength(500) reason!: string;
  @IsBoolean() @IsOptional() allowCorrection?: boolean;
}
export class VersionDto { @IsInt() @Min(1) version!: number; }

export class PrizeQuery {
  @IsString() @MaxLength(64) @IsOptional() tryoutId?: string;
  @IsIn(['UNCLAIMED', 'PENDING_TRANSFER', 'TRANSFERRED', 'TRANSFER_FAILED']) @IsOptional() status?: string;
  @IsIn(['GOPAY', 'OVO', 'DANA']) @IsOptional() provider?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsOptional() claimedFrom?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsOptional() claimedTo?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsOptional() deadlineFrom?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsOptional() deadlineTo?: string;
  @IsIn(['true', 'false']) @IsOptional() overdue?: string;
  @Type(() => Number) @IsInt() @Min(0) @IsOptional() page?: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) @IsOptional() limit?: number;
}

export class HolidayDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
  @IsString() @MaxLength(120) name!: string;
}
