interface Topics{
    BUILD_JOB: string,
    BUILD_LOG: string,
    FIX_JOB: string,
    SANDBOX_CONFIG: string,
    STOP_SANDBOX: string,
}

export const TOPICS: Topics = {
    BUILD_JOB: "build-jobs",
    BUILD_LOG: "build-logs",
    FIX_JOB: "fix-jobs",
    SANDBOX_CONFIG: "sandbox-config",
    STOP_SANDBOX: "stop-sandbox"
};
