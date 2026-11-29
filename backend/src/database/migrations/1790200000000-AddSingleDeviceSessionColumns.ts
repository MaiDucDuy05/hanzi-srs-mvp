import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSingleDeviceSessionColumns1790200000000 implements MigrationInterface {
  name = 'AddSingleDeviceSessionColumns1790200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "active_session_id" character varying(64),
      ADD COLUMN IF NOT EXISTS "active_refresh_jti" character varying(64),
      ADD COLUMN IF NOT EXISTS "session_expires_at" TIMESTAMP WITH TIME ZONE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN IF EXISTS "session_expires_at",
      DROP COLUMN IF EXISTS "active_refresh_jti",
      DROP COLUMN IF EXISTS "active_session_id"
    `);
  }
}
