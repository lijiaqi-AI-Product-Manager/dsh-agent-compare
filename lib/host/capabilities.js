export function hostCapabilities(services) {
    const missing = [], warnings = [];
    if (services.isolation === 'own-root' && typeof services.agents?.create !== 'function')
        missing.push('agents.create');
    if (services.isolation === 'shared-root' && typeof services.subagents?.startActivation !== 'function')
        missing.push('subagents.startActivation');
    if (typeof services.sandbox?.confine !== 'function')
        missing.push('sandbox.confine');
    if (!services.scrubbedParentEnv)
        missing.push('scrubbedParentEnv');
    if (typeof services.commands?.register !== 'function')
        missing.push('commands.register');
    if (typeof services.sessionController?.resolveAgent !== 'function')
        warnings.push('sessionController.resolveAgent');
    return { ok: missing.length === 0, missing, warnings };
}
export function assertHostCapabilities(capabilities, dshVersion) {
    if (!capabilities.ok)
        throw new Error(`当前 DSH ${dshVersion ?? '（版本未知）'} 缺少比较所需接口：${capabilities.missing.join('、')}。请升级或回退至已验证的版本；草稿保留。`);
}
