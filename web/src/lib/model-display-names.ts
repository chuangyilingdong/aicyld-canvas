const FRIENDLY_MODEL_NAMES: Array<[RegExp, string]> = [
    [/(?:^|\/)deepseek(?:-|_)v?4\.1(?:-|_)flash$/i, "DeepSeek V4.1 Flash"],
    [/(?:^|\/)deepseek-v4\.1-flash$/i, "DeepSeek V4.1 Flash"],
    [/(?:^|\/)seedance(?:-|_)2\.5$/i, "Seedance 2.5"],
    [/(?:^|\/)seedance2\.5$/i, "Seedance 2.5"],
    [/(?:^|\/)rh-wan-3-t2v$/i, "万相 3.0"],
    [/(?:^|\/)rh-wan-3-i2v$/i, "万相 3.0 图生视频"],
    [/(?:^|\/)rh-happywan-standard-t2v$/i, "HappyWan Standard"],
    [/(?:^|\/)rh-happywan-standard-i2v$/i, "HappyWan Standard 图生视频"],
    [/(?:^|\/)rh-happywan-standard-ref$/i, "HappyWan Standard 参考生视频"],
    [/(?:^|\/)rh-happywan-prime-t2v$/i, "HappyWan Prime"],
    [/(?:^|\/)rh-happywan-prime-i2v$/i, "HappyWan Prime 图生视频"],
    [/(?:^|\/)rh-happywan-prime-ref$/i, "HappyWan Prime 参考生视频"],
    [/(?:^|\/)rh-wan-2\.7(?:-|_)/i, "万相 2.7"],
    [/(?:^|\/)rh-video-upscale$/i, "RH Video Upscaler"],
    [/(?:^|\/)rh-upscale$/i, "RH Upscale"],
];

export function friendlyModelDisplayName(value: string) {
    const raw = value.trim();
    if (!raw) return "";
    const candidates = [raw, raw.includes("::") ? raw.slice(raw.lastIndexOf("::") + 2) : "", raw.includes(":") ? raw.slice(raw.lastIndexOf(":") + 1) : "", raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : ""].filter(Boolean);
    for (const candidate of candidates) {
        const alias = FRIENDLY_MODEL_NAMES.find(([pattern]) => pattern.test(candidate));
        if (alias) return alias[1];
    }
    return raw;
}