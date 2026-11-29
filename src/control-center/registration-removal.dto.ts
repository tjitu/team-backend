import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class RegistrationRemovalQuery {
  @IsOptional() @IsString() @MaxLength(128) attemptId?: string;
  @IsOptional() @IsString() @MaxLength(128) verificationId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) version?: number;
}
