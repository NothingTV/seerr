import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserPlexServerId1797500000002 implements MigrationInterface {
  name = 'AddUserPlexServerId1797500000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "user" ADD "plexServerId" integer DEFAULT 0`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "plexServerId"`);
  }
}
