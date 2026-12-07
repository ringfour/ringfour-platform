namespace Ringfour.Api.Persistence;

public sealed class AppRecord
{
    public Guid Id { get; set; }
    public Guid PublisherOrganizationId { get; set; }
    public string AppKey { get; set; } = null!;
    public string Name { get; set; } = null!;
    public string Description { get; set; } = null!;
    public Guid CreatedByUserId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

public sealed class AppRevision
{
    public Guid Id { get; set; }
    public Guid AppId { get; set; }
    public Guid PublisherOrganizationId { get; set; }
    public string Release { get; set; } = null!;
    public string Manifest { get; set; } = null!;
    public string? Images { get; set; }
    public string ManifestDigest { get; set; } = null!;
    public string Visibility { get; set; } = "unlisted";
    public Guid PublishedByUserId { get; set; }
    public DateTimeOffset PublishedAt { get; set; }
}

public sealed class AppShare
{
    public Guid Id { get; set; }
    public Guid AppId { get; set; }
    public Guid RevisionId { get; set; }
    public Guid PublisherOrganizationId { get; set; }
    public Guid DestinationOrganizationId { get; set; }
    public Guid GrantedByUserId { get; set; }
    public DateTimeOffset GrantedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

public sealed class AppImport
{
    public Guid Id { get; set; }
    public Guid OrganizationId { get; set; }
    public Guid AppId { get; set; }
    public Guid RevisionId { get; set; }
    public Guid PublisherOrganizationId { get; set; }
    public string SourceKind { get; set; } = "store";
    public Guid? ShareId { get; set; }
    public Guid ImportedByUserId { get; set; }
    public DateTimeOffset ImportedAt { get; set; }
}

public sealed class AppInstallation
{
    public Guid Id { get; set; }
    public Guid OrganizationId { get; set; }
    public Guid RobotId { get; set; }
    public Guid AppId { get; set; }
    public Guid ImportId { get; set; }
    public Guid CreatedByUserId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public Guid? AvailableRevisionId { get; set; }
    public string? InstalledBinding { get; set; }
    public string? Candidate { get; set; }
    public bool LanEnabled { get; set; }
    public DateTimeOffset? LastObservedAt { get; set; }
    public Guid? SelectedSettingsRevisionId { get; set; }
    public DateTimeOffset? RemovedAt { get; set; }
}

public sealed class AppStorageVolume
{
    public Guid Id { get; set; }
    public Guid OrganizationId { get; set; }
    public Guid RobotId { get; set; }
    public Guid DeploymentNamespace { get; set; }
    public Guid? InstallationId { get; set; }
    public string Scope { get; set; } = null!;
    public string Name { get; set; } = null!;
    public string State { get; set; } = "pending";
    public string? ErrorCode { get; set; }
    public Guid CreatedByUserId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? DeletedAt { get; set; }
    public long? UsageBytes { get; set; }
    public DateTimeOffset? MeasuredAt { get; set; }
}

public sealed class AppStorageGrant
{
    public Guid Id { get; set; }
    public Guid VolumeId { get; set; }
    public Guid InstallationId { get; set; }
    public Guid RevisionId { get; set; }
    public string Access { get; set; } = null!;
    public Guid ApprovedByUserId { get; set; }
    public DateTimeOffset ApprovedAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

public sealed class AppStorageDiskObservation
{
    public Guid RobotId { get; set; }
    public Guid DeploymentNamespace { get; set; }
    public long? FreeBytes { get; set; }
    public long ReportSequence { get; set; }
    public DateTimeOffset ObservedAt { get; set; }
}

public sealed class AppSettingsRevision
{
    public Guid Id { get; set; }
    public Guid InstallationId { get; set; }
    public Guid AppId { get; set; }
    public Guid RevisionId { get; set; }
    public string Values { get; set; } = "{}";
    public Guid CreatedByUserId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

public sealed class AppSettingsApplication
{
    public Guid ApplicationId { get; set; }
    public Guid InstallationId { get; set; }
    public Guid RunId { get; set; }
    public Guid SettingsRevisionId { get; set; }
    public Guid? ExpectedAppliedRevisionId { get; set; }
    public Guid? ExpectedSelectedRevisionId { get; set; }
    public bool Initial { get; set; }
    public string State { get; set; } = "pending";
    public string DeliveryState { get; set; } = "queued";
    public string? Outcome { get; set; }
    public string? Reason { get; set; }
    public Guid RequestedByUserId { get; set; }
    public DateTimeOffset RequestedAt { get; set; }
    public DateTimeOffset? DeliveredAt { get; set; }
    public DateTimeOffset? LocallyReceivedAt { get; set; }
    public DateTimeOffset? ReportedAt { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
}

public sealed class AppConfigurationRevision
{
    public Guid Id { get; set; }
    public Guid InstallationId { get; set; }
    public Guid AppId { get; set; }
    public Guid RevisionId { get; set; }
    public string Values { get; set; } = "{}";
    public Guid CreatedByUserId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

public sealed class AppOperation
{
    public string? Command { get; set; }
    public DateTimeOffset? DispatchedAt { get; set; }
    public Guid Id { get; set; }
    public Guid OrganizationId { get; set; }
    public Guid RobotId { get; set; }
    public Guid InstallationId { get; set; }
    public Guid? RunId { get; set; }
    public string Kind { get; set; } = null!;
    public string State { get; set; } = "queued";
    public string? Phase { get; set; }
    public Guid RequestedByUserId { get; set; }
    public DateTimeOffset RequestedAt { get; set; }
    public DateTimeOffset DeadlineAt { get; set; }
    public DateTimeOffset? AcknowledgedAt { get; set; }
    public DateTimeOffset? ObservedAt { get; set; }
    public DateTimeOffset? ReceivedAt { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public string? Failure { get; set; }
}

public sealed class AppRun
{
    public Guid Id { get; set; }
    public Guid OrganizationId { get; set; }
    public Guid RobotId { get; set; }
    public Guid InstallationId { get; set; }
    public Guid StartOperationId { get; set; }
    public string Snapshot { get; set; } = "{}";
    public string Endpoints { get; set; } = "[]";
    public string State { get; set; } = "accepted";
    public Guid RequestedByUserId { get; set; }
    public DateTimeOffset RequestedAt { get; set; }
    public DateTimeOffset? StartedAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
    public DateTimeOffset? ObservedAt { get; set; }
    public DateTimeOffset? ReceivedAt { get; set; }
    public int? ExitCode { get; set; }
    public string? Failure { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public Guid? AppliedSettingsRevisionId { get; set; }
}

public sealed class AppIdempotencyRecord
{
    public Guid Id { get; set; }
    public Guid PrincipalUserId { get; set; }
    public string Route { get; set; } = null!;
    public string Target { get; set; } = null!;
    public string Key { get; set; } = null!;
    public string RequestFingerprint { get; set; } = null!;
    public string Outcome { get; set; } = null!;
    public DateTimeOffset CreatedAt { get; set; }
}

public sealed class RobotExecutionSlot
{
    public Guid RobotId { get; set; }
    public string Source { get; set; } = null!;
    public Guid ExecutionId { get; set; }
    public DateTimeOffset ClaimedAt { get; set; }
}

public sealed class AppRunOutput
{
    public Guid RunId { get; set; }
    public byte[] Stdout { get; set; } = [];
    public byte[] Stderr { get; set; } = [];
    public bool StdoutSealed { get; set; }
    public bool StderrSealed { get; set; }
    public bool StdoutTruncated { get; set; }
    public bool StderrTruncated { get; set; }
}

public sealed class AppArtifact
{
    public Guid Id { get; set; }
    public Guid RunId { get; set; }
    public string Path { get; set; } = null!;
    public long Size { get; set; }
    public string Sha256 { get; set; } = null!;
    public string ContentType { get; set; } = null!;
    public DateTimeOffset? PublishedAt { get; set; }
}
