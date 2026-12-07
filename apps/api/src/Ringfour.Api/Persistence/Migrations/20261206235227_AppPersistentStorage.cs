using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ringfour.Api.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AppPersistentStorage : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "storage_supported",
                table: "robot_app_inventory",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.CreateTable(
                name: "app_storage_disk_observations",
                columns: table => new
                {
                    robot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    deployment_namespace = table.Column<Guid>(type: "uuid", nullable: false),
                    free_bytes = table.Column<long>(type: "bigint", nullable: true),
                    report_sequence = table.Column<long>(type: "bigint", nullable: false),
                    observed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_app_storage_disk_observations", x => x.robot_id);
                    table.CheckConstraint("ck_app_storage_disk_free", "free_bytes IS NULL OR free_bytes >= 0");
                    table.ForeignKey(
                        name: "FK_app_storage_disk_observations_robots_robot_id",
                        column: x => x.robot_id,
                        principalTable: "robots",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "app_storage_volumes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    organization_id = table.Column<Guid>(type: "uuid", nullable: false),
                    robot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    deployment_namespace = table.Column<Guid>(type: "uuid", nullable: false),
                    installation_id = table.Column<Guid>(type: "uuid", nullable: true),
                    scope = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    name = table.Column<string>(type: "character varying(36)", maxLength: 36, nullable: false),
                    state = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    error_code = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: true),
                    created_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    deleted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    usage_bytes = table.Column<long>(type: "bigint", nullable: true),
                    measured_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_app_storage_volumes", x => x.id);
                    table.CheckConstraint("ck_app_storage_volume_scope", "(scope = 'private' AND installation_id IS NOT NULL AND name = installation_id::text) OR (scope = 'shared' AND installation_id IS NULL AND name ~ '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' AND length(name) <= 32)");
                    table.CheckConstraint("ck_app_storage_volume_state", "state IN ('pending','available','deleting','deleted','error')");
                    table.CheckConstraint("ck_app_storage_volume_usage", "usage_bytes IS NULL OR usage_bytes >= 0");
                    table.ForeignKey(
                        name: "FK_app_storage_volumes_app_installations_installation_id",
                        column: x => x.installation_id,
                        principalTable: "app_installations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_app_storage_volumes_robots_robot_id_organization_id",
                        columns: x => new { x.robot_id, x.organization_id },
                        principalTable: "robots",
                        principalColumns: new[] { "id", "organization_id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_app_storage_volumes_users_created_by_user_id",
                        column: x => x.created_by_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "app_storage_grants",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    volume_id = table.Column<Guid>(type: "uuid", nullable: false),
                    installation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    revision_id = table.Column<Guid>(type: "uuid", nullable: false),
                    access = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    approved_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    approved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_app_storage_grants", x => x.id);
                    table.CheckConstraint("ck_app_storage_grant_access", "access IN ('read-only','read-write')");
                    table.ForeignKey(
                        name: "FK_app_storage_grants_app_installations_installation_id",
                        column: x => x.installation_id,
                        principalTable: "app_installations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_app_storage_grants_app_revisions_revision_id",
                        column: x => x.revision_id,
                        principalTable: "app_revisions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_app_storage_grants_app_storage_volumes_volume_id",
                        column: x => x.volume_id,
                        principalTable: "app_storage_volumes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_app_storage_grants_users_approved_by_user_id",
                        column: x => x.approved_by_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_grants_approved_by_user_id",
                table: "app_storage_grants",
                column: "approved_by_user_id");

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_grants_installation_id",
                table: "app_storage_grants",
                column: "installation_id");

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_grants_revision_id",
                table: "app_storage_grants",
                column: "revision_id");

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_grants_volume_id_installation_id_revision_id",
                table: "app_storage_grants",
                columns: new[] { "volume_id", "installation_id", "revision_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_volumes_created_by_user_id",
                table: "app_storage_volumes",
                column: "created_by_user_id");

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_volumes_installation_id",
                table: "app_storage_volumes",
                column: "installation_id");

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_volumes_robot_id_deployment_namespace_scope_name",
                table: "app_storage_volumes",
                columns: new[] { "robot_id", "deployment_namespace", "scope", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_app_storage_volumes_robot_id_organization_id",
                table: "app_storage_volumes",
                columns: new[] { "robot_id", "organization_id" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "app_storage_disk_observations");

            migrationBuilder.DropTable(
                name: "app_storage_grants");

            migrationBuilder.DropTable(
                name: "app_storage_volumes");

            migrationBuilder.DropColumn(
                name: "storage_supported",
                table: "robot_app_inventory");
        }
    }
}
