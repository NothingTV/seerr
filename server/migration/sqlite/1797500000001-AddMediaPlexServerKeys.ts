import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMediaPlexServerKeys1797500000001 implements MigrationInterface {
  name = 'AddMediaPlexServerKeys1797500000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "media" ADD "plexServerKeys" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "plexServerKeys"`);
  }
}
