using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Ringfour.Api.Connectivity;
using Ringfour.Api.Errors;
using Ringfour.Api.Identity;
using Ringfour.Api.Persistence;
using Ringfour.Api.Robots;

namespace Ringfour.Api.Apps;

public static class AppStorageEndpoints
{
    public static void MapAppStorageEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/v1").RequireAuthorization().WithMetadata(new AppErrorResponse());
        group.MapGet("/robots/{robotId:guid}/app-storage", List);
        group.MapPost("/robots/{robotId:guid}/app-storage/volumes", Create);
        group.MapDelete("/robots/{robotId:guid}/app-storage/volumes/{volumeId:guid}", Delete);
        group.MapPut("/app-installations/{installationId:guid}/storage-grants/{volumeId:guid}", Grant);
        group.MapDelete("/app-installations/{installationId:guid}/storage-grants/{grantId:guid}", Revoke);
        routes.MapGet("/v1/device/app-storage-work", Work).WithMetadata(new AppErrorResponse());
        routes.MapPut("/v1/device/app-storage-observations", Observe).WithMetadata(new AppErrorResponse());
    }

    private static JsonObject VolumeJson(AppStorageVolume volume) => new()
    {
        ["id"] = volume.Id.ToString(), ["robot_id"] = volume.RobotId.ToString(),
        ["installation_id"] = volume.InstallationId?.ToString(), ["scope"] = volume.Scope,
        ["name"] = volume.Name, ["state"] = volume.State, ["error_code"] = volume.ErrorCode,
        ["usage_bytes"] = volume.UsageBytes, ["measured_at"] = volume.MeasuredAt is null ? null : AppProtocol.Timestamp(volume.MeasuredAt.Value),
        ["measurement_stale"] = volume.MeasuredAt is null || volume.MeasuredAt < DateTimeOffset.UtcNow.AddMinutes(-5),
        ["created_at"] = AppProtocol.Timestamp(volume.CreatedAt), ["deleted_at"] = volume.DeletedAt is null ? null : AppProtocol.Timestamp(volume.DeletedAt.Value)
    };

    private static bool UsesVolume(AppRun run, AppStorageVolume volume)
    {
        var storage = JsonNode.Parse(run.Snapshot)?["storage"];
        return volume.Scope == "private"
            ? run.InstallationId == volume.InstallationId && storage?["persistent"]?.GetValue<bool>() == true
            : storage?["shared"]?.AsArray().Any(item => item?["name"]?.GetValue<string>() == volume.Name) == true;
    }

    private static async Task<IResult> List(Guid robotId, HttpContext c, RingfourDbContext db, DeviceConnectionManager manager, IConfiguration config, CancellationToken ct)
    {
        await RobotAccess.RequireRobotAccess(c, db, robotId, OrgRole.Operator, ct);
        var inventory = await db.RobotAppInventories.AsNoTracking().SingleOrDefaultAsync(x => x.RobotId == robotId, ct);
        var volumes = await db.AppStorageVolumes.AsNoTracking().Where(x => x.RobotId == robotId &&
            (inventory == null || x.DeploymentNamespace == inventory.DeploymentNamespace)).OrderBy(x => x.Scope).ThenBy(x => x.Name).ToListAsync(ct);
        var grants = await db.AppStorageGrants.AsNoTracking().Where(x => volumes.Select(v => v.Id).Contains(x.VolumeId) && x.RevokedAt == null).ToListAsync(ct);
        var disk = await db.AppStorageDiskObservations.AsNoTracking().SingleOrDefaultAsync(x => x.RobotId == robotId, ct);
        var currentDisk = disk is not null && inventory is not null && disk.DeploymentNamespace == inventory.DeploymentNamespace;
        var presence = await db.RobotPresences.AsNoTracking().SingleOrDefaultAsync(x => x.RobotId == robotId, ct);
        var session = manager.Get(robotId);
        var online = session?.Socket.State == System.Net.WebSockets.WebSocketState.Open && presence?.SessionId == session.SessionId &&
            presence.LastSeenAt >= DateTimeOffset.UtcNow.AddSeconds(-config.GetValue("Connectivity:OfflineThresholdSeconds", 45));
        return Results.Json(new JsonObject {
            ["robot_id"] = robotId.ToString(), ["deployment_namespace"] = inventory?.DeploymentNamespace.ToString(),
            ["connectivity"] = online ? "online" : "offline",
            ["volumes"] = new JsonArray(volumes.Select(VolumeJson).Cast<JsonNode?>().ToArray()),
            ["grants"] = new JsonArray(grants.Select(g => new JsonObject {
                ["id"] = g.Id.ToString(), ["volume_id"] = g.VolumeId.ToString(), ["installation_id"] = g.InstallationId.ToString(),
                ["revision_id"] = g.RevisionId.ToString(), ["access"] = g.Access, ["approved_at"] = AppProtocol.Timestamp(g.ApprovedAt)
            }).Cast<JsonNode?>().ToArray()),
            ["free_bytes"] = currentDisk ? disk!.FreeBytes : null,
            ["disk_observed_at"] = currentDisk ? AppProtocol.Timestamp(disk!.ObservedAt) : null,
            ["disk_measurement_stale"] = !online || !currentDisk || disk!.ObservedAt < DateTimeOffset.UtcNow.AddMinutes(-5)
        });
    }

    private static async Task<IResult> Create(Guid robotId, HttpContext c, RingfourDbContext db, CancellationToken ct)
    {
        var (user, robot) = await RobotAccess.RequireRobotAccess(c, db, robotId, OrgRole.Operator, ct);
        var body = await AppProtocol.Read(c.Request, "storage_create", ct);
        var name = body["name"]!.GetValue<string>();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Robots.FromSqlInterpolated($"SELECT * FROM robots WHERE id = {robotId} FOR UPDATE").AsNoTracking().SingleAsync(ct);
        var inventory = await db.RobotAppInventories.SingleOrDefaultAsync(x => x.RobotId == robotId, ct);
        if (inventory is null || !inventory.StorageSupported)
            throw ApiException.Conflict("daemon_upgrade_required", "The robot needs an App storage-capable Daemon.");
        if (await db.AppStorageVolumes.CountAsync(x => x.RobotId == robotId && x.DeploymentNamespace == inventory.DeploymentNamespace && x.State != "deleted", ct) >= 64)
            throw ApiException.Conflict("storage_unavailable", "This robot has reached the App volume count limit.");
        var volume = await db.AppStorageVolumes.SingleOrDefaultAsync(x => x.RobotId == robotId &&
            x.DeploymentNamespace == inventory.DeploymentNamespace && x.Scope == "shared" && x.Name == name, ct);
        if (volume is not null && volume.State != "deleted")
            throw ApiException.Conflict("storage_unavailable", "A shared volume with that name already exists.");
        if (volume is null)
        {
            volume = new AppStorageVolume { Id = Guid.NewGuid(), OrganizationId = robot.OrganizationId,
                RobotId = robotId, DeploymentNamespace = inventory.DeploymentNamespace, Scope = "shared", Name = name,
                CreatedByUserId = user.Id, CreatedAt = DateTimeOffset.UtcNow };
            db.AppStorageVolumes.Add(volume);
        }
        else
        {
            volume.State = "pending"; volume.DeletedAt = null; volume.ErrorCode = null;
            volume.UsageBytes = null; volume.MeasuredAt = null;
            volume.CreatedByUserId = user.Id; volume.CreatedAt = DateTimeOffset.UtcNow;
        }
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        return Results.Json(VolumeJson(volume), statusCode: 202);
    }

    private static async Task<IResult> Grant(Guid installationId, Guid volumeId, HttpContext c, RingfourDbContext db, CancellationToken ct)
    {
        var installation = await db.AppInstallations.AsNoTracking().SingleOrDefaultAsync(x => x.Id == installationId && x.RemovedAt == null, ct)
            ?? throw ApiException.NotFound("Installation is not accessible.");
        var (user, _) = await RobotAccess.RequireRobotAccess(c, db, installation.RobotId, OrgRole.Operator, ct);
        var body = await AppProtocol.Read(c.Request, "storage_grant", ct);
        var revisionId = Guid.Parse(body["revision_id"]!.GetValue<string>());
        var access = body["access"]!.GetValue<string>();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Robots.FromSqlInterpolated($"SELECT * FROM robots WHERE id = {installation.RobotId} FOR UPDATE").AsNoTracking().SingleAsync(ct);
        var current = await db.AppInstallations.SingleAsync(x => x.Id == installationId, ct);
        var binding = current.InstalledBinding is null ? null : JsonNode.Parse(current.InstalledBinding);
        if (current.RemovedAt is not null || binding?["revision_id"]?.GetValue<string>() != revisionId.ToString())
            throw ApiException.Conflict("stale_installation", "Grant access for the installed release only.");
        var revision = await db.AppRevisions.AsNoTracking().SingleOrDefaultAsync(x => x.Id == revisionId && x.AppId == current.AppId, ct)
            ?? throw ApiException.NotFound("Release is not accessible.");
        var declaration = AppManifest.Validate(revision.Manifest)["storage"]?["shared"]?.AsArray();
        var volume = await db.AppStorageVolumes.SingleOrDefaultAsync(x => x.Id == volumeId && x.RobotId == current.RobotId &&
            x.OrganizationId == current.OrganizationId && x.Scope == "shared" && (x.State == "pending" || x.State == "available"), ct)
            ?? throw ApiException.NotFound("Shared volume is not available on this robot.");
        if (declaration is null || !declaration.Any(x => x!["name"]!.GetValue<string>() == volume.Name && x["access"]!.GetValue<string>() == access))
            throw ApiException.Conflict("storage_access_required", "The installed release does not request this exact volume and access mode.");
        var inventory = await db.RobotAppInventories.AsNoTracking().SingleAsync(x => x.RobotId == current.RobotId, ct);
        if (volume.DeploymentNamespace != inventory.DeploymentNamespace)
            throw ApiException.Conflict("ownership_conflict", "Volume belongs to another deployment namespace.");
        var grant = await db.AppStorageGrants.SingleOrDefaultAsync(x => x.VolumeId == volumeId && x.InstallationId == installationId && x.RevisionId == revisionId, ct);
        if (grant is null)
        {
            grant = new AppStorageGrant { Id = Guid.NewGuid(), VolumeId = volumeId, InstallationId = installationId,
                RevisionId = revisionId, Access = access, ApprovedByUserId = user.Id, ApprovedAt = DateTimeOffset.UtcNow };
            db.AppStorageGrants.Add(grant);
        }
        else
        {
            grant.Access = access; grant.ApprovedByUserId = user.Id; grant.ApprovedAt = DateTimeOffset.UtcNow; grant.RevokedAt = null;
        }
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        return Results.Json(new { id = grant.Id, volume_id = volumeId, installation_id = installationId, revision_id = revisionId, access, approved_at = AppProtocol.Timestamp(grant.ApprovedAt) });
    }

    private static async Task<IResult> Revoke(Guid installationId, Guid grantId, HttpContext c, RingfourDbContext db, CancellationToken ct)
    {
        var installation = await db.AppInstallations.AsNoTracking().SingleOrDefaultAsync(x => x.Id == installationId, ct)
            ?? throw ApiException.NotFound("Installation is not accessible.");
        await RobotAccess.RequireRobotAccess(c, db, installation.RobotId, OrgRole.Operator, ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Robots.FromSqlInterpolated($"SELECT * FROM robots WHERE id = {installation.RobotId} FOR UPDATE").AsNoTracking().SingleAsync(ct);
        var grant = await db.AppStorageGrants.SingleOrDefaultAsync(x => x.Id == grantId && x.InstallationId == installationId, ct)
            ?? throw ApiException.NotFound("Storage grant is not accessible.");
        var volume = await db.AppStorageVolumes.AsNoTracking().SingleAsync(x => x.Id == grant.VolumeId, ct);
        var activeRuns = await db.AppRuns.AsNoTracking().Where(x => x.InstallationId == installationId &&
            (x.State == "accepted" || x.State == "running")).ToListAsync(ct);
        if (activeRuns.Any(x => JsonNode.Parse(x.Snapshot)?["revision_id"]?.GetValue<string>() == grant.RevisionId.ToString() && UsesVolume(x, volume)))
            throw ApiException.Conflict("execution_conflict", "Stop the active App run before revoking storage access.");
        grant.RevokedAt ??= DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> Delete(Guid robotId, Guid volumeId, HttpContext c, RingfourDbContext db, CancellationToken ct)
    {
        await RobotAccess.RequireRobotAccess(c, db, robotId, OrgRole.Operator, ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Robots.FromSqlInterpolated($"SELECT * FROM robots WHERE id = {robotId} FOR UPDATE").AsNoTracking().SingleAsync(ct);
        var volume = await db.AppStorageVolumes.SingleOrDefaultAsync(x => x.Id == volumeId && x.RobotId == robotId, ct)
            ?? throw ApiException.NotFound("Volume is not accessible.");
        var inventory = await db.RobotAppInventories.AsNoTracking().SingleOrDefaultAsync(x => x.RobotId == robotId, ct);
        if (inventory is null || volume.DeploymentNamespace != inventory.DeploymentNamespace)
            throw ApiException.NotFound("Volume is not accessible in this deployment.");
        if (await db.AppStorageGrants.AnyAsync(x => x.VolumeId == volumeId && x.RevokedAt == null, ct))
            throw ApiException.Conflict("execution_conflict", "Revoke all grants before deleting this volume.");
        var activeRuns = await db.AppRuns.AsNoTracking().Where(x => x.RobotId == robotId &&
            (x.State == "accepted" || x.State == "running")).ToListAsync(ct);
        if (activeRuns.Any(x => UsesVolume(x, volume)))
            throw ApiException.Conflict("execution_conflict", "Stop the App using this volume before deleting it.");
        if (volume.State != "deleted") { volume.State = "deleting"; volume.ErrorCode = null; }
        await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
        return Results.Json(VolumeJson(volume), statusCode: 202);
    }

    private static async Task<IResult> Work(HttpContext c, RingfourDbContext db, DeviceConnectionManager manager, CancellationToken ct)
    {
        var robot = await AppInventoryEndpoints.Authenticate(c, db, ct);
        var inventory = await AppInstallationDevice.Session(c, db, manager, robot.Id, ct);
        if (!inventory.StorageSupported)
            throw ApiException.Conflict("daemon_upgrade_required", "Negotiate App storage support first.");
        var volumes = await db.AppStorageVolumes.AsNoTracking().Where(x => x.RobotId == robot.Id &&
            x.DeploymentNamespace == inventory.DeploymentNamespace && x.State != "deleted").OrderBy(x => x.CreatedAt).ToListAsync(ct);
        return Results.Json(new JsonObject {
            ["robot_id"] = robot.Id.ToString(), ["deployment_namespace"] = inventory.DeploymentNamespace.ToString(),
            ["volumes"] = new JsonArray(volumes.Select(x => new JsonObject {
                ["id"] = x.Id.ToString(), ["scope"] = x.Scope, ["name"] = x.Name,
                ["installation_id"] = x.InstallationId?.ToString(), ["state"] = x.State
            }).Cast<JsonNode?>().ToArray())
        });
    }

    private static async Task<IResult> Observe(HttpContext c, RingfourDbContext db, DeviceConnectionManager manager, CancellationToken ct)
    {
        var robot = await AppInventoryEndpoints.Authenticate(c, db, ct);
        var body = await AppProtocol.Read(c.Request, "storage_device_report", ct);
        var reportId = Guid.Parse(body["report_id"]!.GetValue<string>());
        var sequence = AppProtocol.Integer(body["report_sequence"]!);
        var ns = Guid.Parse(body["deployment_namespace"]!.GetValue<string>());
        var digest = AppProtocol.Digest(body);
        var fence = manager.AppSessionFence(robot.Id); await fence.WaitAsync(ct);
        try
        {
            await AppInventoryEndpoints.Authenticate(c, db, ct);
            var inventory = await AppInstallationDevice.Session(c, db, manager, robot.Id, ct);
            if (!inventory.StorageSupported || inventory.DeploymentNamespace != ns)
                throw ApiException.Conflict("ownership_conflict", "App storage session or namespace does not match.");
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await db.Robots.FromSqlInterpolated($"SELECT * FROM robots WHERE id = {robot.Id} FOR UPDATE").AsNoTracking().SingleAsync(ct);
            var previous = await db.AppDeviceReports.AsNoTracking().SingleOrDefaultAsync(x => x.RobotId == robot.Id && x.ReportId == reportId, ct);
            if (previous is not null)
            {
                if (previous.Route != "storage" || previous.BodySha256 != digest)
                    throw ApiException.Conflict("conflicting_report", "Report ID content changed.");
                return Results.Json(JsonNode.Parse(previous.Receipt));
            }
            var disk = await db.AppStorageDiskObservations.SingleOrDefaultAsync(x => x.RobotId == robot.Id, ct);
            if (sequence != (disk?.ReportSequence ?? 0) + 1)
                throw ApiException.Conflict("stale_observation", "Storage report sequence must advance by one.");
            var observedAt = DateTimeOffset.Parse(body["observed_at"]!.GetValue<string>());
            if (observedAt > DateTimeOffset.UtcNow.AddMinutes(5) || (disk is not null && observedAt < disk.ObservedAt))
                throw ApiException.Conflict("stale_observation", "Storage observation time regressed or is in the future.");
            var reports = body["volumes"]!.AsArray();
            if (reports.Select(x => x!["volume_id"]!.GetValue<string>()).Distinct().Count() != reports.Count)
                throw ApiException.Conflict("invalid_observation", "Storage report repeats a volume.");
            foreach (var item in reports)
            {
                var id = Guid.Parse(item!["volume_id"]!.GetValue<string>());
                var volume = await db.AppStorageVolumes.SingleOrDefaultAsync(x => x.Id == id && x.RobotId == robot.Id && x.DeploymentNamespace == ns, ct)
                    ?? throw ApiException.Conflict("invalid_observation", "Unknown storage volume in report.");
                var state = item["state"]!.GetValue<string>();
                if ((state == "deleted") != (volume.State == "deleting") && state != "error")
                    throw ApiException.Conflict("invalid_observation", "Storage result does not match desired volume state.");
                if (volume.State == "deleted")
                    throw ApiException.Conflict("invalid_observation", "Deleted volume cannot receive another result.");
                volume.ErrorCode = item["error_code"]?.GetValue<string>();
                volume.UsageBytes = state == "available" && item["usage_bytes"] is JsonNode usage ? AppProtocol.Integer(usage) : null;
                volume.MeasuredAt = observedAt;
                if (state == "deleted") { volume.State = "deleted"; volume.DeletedAt = observedAt; }
                else if (state == "available") volume.State = "available";
                else if (volume.State != "deleting") volume.State = "error";
            }
            if (disk is null)
            {
                disk = new AppStorageDiskObservation { RobotId = robot.Id, DeploymentNamespace = ns };
                db.AppStorageDiskObservations.Add(disk);
            }
            else if (disk.DeploymentNamespace != ns)
                throw ApiException.Conflict("ownership_conflict", "Storage observation belongs to another namespace.");
            disk.ReportSequence = sequence; disk.ObservedAt = observedAt;
            disk.FreeBytes = body["free_bytes"] is JsonNode free ? AppProtocol.Integer(free) : null;
            var receipt = new JsonObject { ["report_id"] = reportId.ToString(), ["report_sequence"] = sequence,
                ["received_at"] = AppProtocol.Timestamp(DateTimeOffset.UtcNow) };
            db.AppDeviceReports.Add(new AppDeviceReport { RobotId = robot.Id, ReportId = reportId,
                DeploymentNamespace = ns, Route = "storage", Sequence = sequence,
                BodySha256 = digest, Receipt = receipt.ToJsonString() });
            await db.SaveChangesAsync(ct); await tx.CommitAsync(ct);
            return Results.Json(receipt);
        }
        finally { fence.Release(); }
    }
    internal static async Task<JsonObject?> Snapshot(RingfourDbContext db, AppInstallation installation,
        AppRevision revision, JsonObject manifest, RobotAppInventory inventory, Guid userId, CancellationToken ct)
    {
        if (manifest["storage"] is not JsonObject declaration) return null;
        var persistent = declaration["persistent"]?.GetValue<bool>() ?? false;
        var requested = declaration["shared"]?.AsArray() ?? new JsonArray();
        if (!persistent && requested.Count == 0) return null;
        if (!inventory.StorageSupported)
            throw ApiException.Conflict("daemon_upgrade_required", "The robot needs an App storage-capable Daemon.");
        if (persistent)
        {
            var name = installation.Id.ToString();
            var existing = await db.AppStorageVolumes.SingleOrDefaultAsync(x => x.RobotId == installation.RobotId &&
                x.DeploymentNamespace == inventory.DeploymentNamespace && x.Scope == "private" && x.Name == name, ct);
            if (existing is null)
            {
                if (await db.AppStorageVolumes.CountAsync(x => x.RobotId == installation.RobotId &&
                    x.DeploymentNamespace == inventory.DeploymentNamespace && x.State != "deleted", ct) >= 64)
                    throw ApiException.Conflict("storage_unavailable", "This robot has reached the App volume count limit.");
                db.AppStorageVolumes.Add(new AppStorageVolume { Id = Guid.NewGuid(), OrganizationId = installation.OrganizationId,
                    RobotId = installation.RobotId, DeploymentNamespace = inventory.DeploymentNamespace,
                    InstallationId = installation.Id, Scope = "private", Name = name, CreatedByUserId = userId,
                    CreatedAt = DateTimeOffset.UtcNow });
            }
            else if (existing.InstallationId != installation.Id || existing.State is "deleting" or "error")
                throw ApiException.Conflict("storage_unavailable", "Private storage is unavailable for this installation.");
            else if (existing.State == "deleted")
            {
                existing.State = "pending"; existing.DeletedAt = null; existing.ErrorCode = null;
                existing.UsageBytes = null; existing.MeasuredAt = null;
                existing.CreatedAt = DateTimeOffset.UtcNow; existing.CreatedByUserId = userId;
            }
        }
        var shared = new JsonArray();
        foreach (var item in requested)
        {
            var name = item!["name"]!.GetValue<string>();
            var access = item["access"]!.GetValue<string>();
            var volume = await db.AppStorageVolumes.AsNoTracking().SingleOrDefaultAsync(x => x.RobotId == installation.RobotId &&
                x.DeploymentNamespace == inventory.DeploymentNamespace && x.Scope == "shared" && x.Name == name &&
                (x.State == "pending" || x.State == "available"), ct);
            if (volume is null)
                throw ApiException.Conflict("storage_unavailable", $"Shared volume '{name}' is not available on this robot.");
            if (!await db.AppStorageGrants.AnyAsync(x => x.VolumeId == volume.Id && x.InstallationId == installation.Id &&
                x.RevisionId == revision.Id && x.Access == access && x.RevokedAt == null, ct))
                throw ApiException.Conflict("storage_access_required", $"Approve {access} access to '{name}' for this installation and release before starting.");
            shared.Add(new JsonObject { ["name"] = name, ["access"] = access });
        }
        return new JsonObject { ["persistent"] = persistent, ["shared"] = shared };
    }
}
