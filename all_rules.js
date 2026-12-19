// 参考 Verge Rev 示例 Script 配置
//
// 适用客户端: Clash Verge Rev (≥ 1.7.2) / Mihomo Party (≥ 1.5.10) / FlClash (≥ 0.8.6)
// 最后更新时间: 2026-12-19

// 统一资源加速前缀（如某镜像波动，仅修改此处即可全局切换）
// 备选 CDN: "https://jsd.onmicrosoft.cn/gh" | "https://fastly.jsdelivr.net/gh"
const CDN_PREFIX = "https://cdn.jsdmirror.com/gh";
// 官方直链托管（实测 55/55 图标直连无 421）；备选: `${CDN_PREFIX}/clash-verge-rev/clash-verge-rev.github.io@main/docs/assets/icons`
const ICON_BASE = "https://www.clashverge.dev/assets/icons";

const PROXY_NAME = "Proxy";
const DEFAULT_TEST_URL = "https://www.gstatic.com/generate_204";

// 规则集通用配置
const ruleProviderCommon = {
  type: "http",
  interval: 86400,
};

// 测速 / 负载均衡策略组通用配置（默认开启 lazy，避免大量隐藏组在后台盲测触发风控）
const groupBaseOption = {
  interval: 300,
  timeout: 3000,
  url: DEFAULT_TEST_URL,
  lazy: true,
  "max-failed-times": 3,
};

// 程序入口
function main(config) {
  const rawProxies = Array.isArray(config?.proxies) ? config.proxies : [];
  const proxyProviders =
    config?.["proxy-providers"] && typeof config["proxy-providers"] === "object"
      ? Object.keys(config["proxy-providers"])
      : [];

  if (rawProxies.length === 0 && proxyProviders.length === 0) {
    throw new Error("配置文件中未找到任何代理");
  }

  // 覆盖通用配置（保持严格类型，避免覆盖客户端已设端口）
  config["mixed-port"] = Number(config["mixed-port"]) || 7890;
  config["tcp-concurrent"] = true;
  config["allow-lan"] = true;
  config["ipv6"] = false; // 与 dns.ipv6 保持一致；如需 IPv6 可两处同改为 true
  config["log-level"] = "info";
  config["unified-delay"] = true;
  config["find-process-mode"] = "strict";
  config["global-client-fingerprint"] = "chrome";

  // 覆盖 DNS 配置（国内直连阿里 DoH + 经代理的海外 DoH Fallback，防止污染、循环解析与直连 1.1.1.1/8.8.8.8 超时）
  config["dns"] = {
    enable: true,
    listen: "0.0.0.0:1053",
    ipv6: false,
    "enhanced-mode": "fake-ip",
    "fake-ip-range": "198.18.0.1/16",
    "fake-ip-filter": [
      "*",
      "+.lan",
      "+.local",
      "+.direct",
      "+.msftconnecttest.com",
      "+.msftncsi.com",
      "time.*.com",
      "ntp.*.com",
      "+.tailscale.com",
      "+.tailscale.io",
    ],
    "default-nameserver": ["223.5.5.5", "223.6.6.6", "119.29.29.29"],
    "proxy-server-nameserver": ["https://223.5.5.5/dns-query", "https://223.6.6.6/dns-query"],
    "direct-nameserver": ["https://223.5.5.5/dns-query", "https://223.6.6.6/dns-query"],
    "direct-nameserver-follow-policy": false,
    nameserver: ["https://223.5.5.5/dns-query", "https://223.6.6.6/dns-query"],
    fallback: [
      `https://1.1.1.1/dns-query#${PROXY_NAME}`,
      `https://8.8.8.8/dns-query#${PROXY_NAME}`,
    ],
    "fallback-filter": {
      geoip: true,
      "geoip-code": "CN",
      ipcidr: ["240.0.0.0/4"],
    },
  };

  // 覆盖 GeoData 配置
  config["geodata-mode"] = true;
  config["geox-url"] = {
    geoip: `${CDN_PREFIX}/MetaCubeX/meta-rules-dat@release/geoip.dat`,
    geosite: `${CDN_PREFIX}/MetaCubeX/meta-rules-dat@release/geosite.dat`,
    mmdb: `${CDN_PREFIX}/MetaCubeX/meta-rules-dat@release/country.mmdb`,
    asn: `${CDN_PREFIX}/MetaCubeX/meta-rules-dat@release/GeoLite2-ASN.mmdb`,
  };

  // 覆盖域名嗅探配置
  config["sniffer"] = {
    enable: true,
    "parse-pure-ip": true,
    sniff: {
      TLS: {
        ports: [443, 8443],
      },
      HTTP: {
        ports: [80, "8080-8880"],
        "override-destination": true,
      },
      QUIC: {
        ports: [443, 8443],
      },
    },
  };

  // 覆盖 TUN 配置
  config["tun"] = {
    enable: true,
    stack: "mixed",
    "dns-hijack": ["any:53"],
    "auto-route": true,
    "auto-detect-interface": true,
  };

  // 重写策略组
  overwriteProxyGroups(config, rawProxies, proxyProviders);

  // 自定义规则（IP-CIDR 必须带 no-resolve，避免触发全量域名提前做本地 DNS 解析）
  const customRules = [
    //"DOMAIN-SUFFIX,bitbrowser.cn,漏网之鱼",
    //"DOMAIN-SUFFIX,bitbrowser.com,漏网之鱼",
    "DOMAIN-SUFFIX,tailscale.com,DIRECT",
    "DOMAIN-SUFFIX,tailscale.io,DIRECT",
    "IP-CIDR,100.64.0.0/10,DIRECT,no-resolve",
    "IP-CIDR,183.230.113.152/32,REJECT,no-resolve",
    `IP-CIDR,1.12.12.12/32,${PROXY_NAME},no-resolve`,
  ];

  // 分流规则（严格按优先级：内网/直连应用 -> 自定义 -> 广告拦截 -> 应用/Apple分流 -> 国内域名 -> 国内IP -> 兜底）
  const rules = [
    // 1. 局域网与本地应用直连
    "RULE-SET,private,DIRECT",
    "RULE-SET,applications,DIRECT",
    "GEOIP,LAN,DIRECT,no-resolve",
    "RULE-SET,lancidr,DIRECT,no-resolve",

    // 2. 自定义规则
    ...customRules,

    // 3. 广告拦截（置于国内直连规则之前，防止国内广告被提前放行）
    "RULE-SET,reject,广告拦截",
    "RULE-SET,AD,广告拦截",
    "RULE-SET,EasyList,广告拦截",
    "RULE-SET,EasyListChina,广告拦截",
    "RULE-SET,EasyPrivacy,广告拦截",
    "RULE-SET,ProgramAD,广告拦截",

    // 4. 常用海外服务与 Apple 分流（置于国内直连之前，防止被 CN 规则截胡）
    "RULE-SET,telegram,Telegram,no-resolve",
    "RULE-SET,openai,ChatGPT",
    "RULE-SET,claude,Claude",
    "RULE-SET,github,Github",
    "RULE-SET,twitter,X.com",
    "RULE-SET,youtube,YouTube",
    "RULE-SET,google,Google",
    "RULE-SET,googleFCM,Google",
    "RULE-SET,onedrive,OneDrive",
    "RULE-SET,microsoft,Microsoft",
    "RULE-SET,apple,Apple",
    "RULE-SET,icloud,Apple",

    // 5. 国内域名直连
    "GEOSITE,geolocation-cn,DIRECT",
    "RULE-SET,direct,DIRECT",

    // 6. 国内 IP 兜底直连（置于全部域名规则之后，确保未收录的冷门国内站点也能直连）
    "RULE-SET,cncidr,DIRECT",
    "GEOIP,CN,DIRECT",

    // 7. 兜底规则
    "MATCH,漏网之鱼",
  ];

  // 规则集提供者（已移除未引用的冗余规则集，并修正 direct 的 behavior 为 classical）
  const ruleProviders = {
    microsoft: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/Microsoft/Microsoft.yaml`,
      path: "./ruleset/Microsoft.yaml",
    },
    onedrive: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/OneDrive/OneDrive.yaml`,
      path: "./ruleset/OneDrive.yaml",
    },
    reject: {
      ...ruleProviderCommon,
      behavior: "domain",
      url: `${CDN_PREFIX}/Loyalsoldier/clash-rules@release/reject.txt`,
      path: "./ruleset/reject.yaml",
    },
    icloud: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/iCloud/iCloud.yaml`,
      path: "./ruleset/icloud.yaml",
    },
    apple: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/Apple/Apple_Classical.yaml`,
      path: "./ruleset/apple.yaml",
    },
    google: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/Google/Google.yaml`,
      path: "./ruleset/google.yaml",
    },
    googleFCM: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/GoogleFCM/GoogleFCM.yaml`,
      path: "./ruleset/GoogleFCM.yaml",
    },
    youtube: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/YouTube/YouTube.yaml`,
      path: "./ruleset/YouTube.yaml",
    },
    openai: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/OpenAI/OpenAI.yaml`,
      path: "./ruleset/custom/openai.yaml",
    },
    claude: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/Claude/Claude.yaml`,
      path: "./ruleset/custom/Claude.yaml",
    },
    github: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/GitHub/GitHub.yaml`,
      path: "./ruleset/custom/GitHub.yaml",
    },
    telegram: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/Telegram/Telegram.yaml`,
      path: "./ruleset/custom/telegram.yaml",
    },
    twitter: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/Twitter/Twitter.yaml`,
      path: "./ruleset/custom/Twitter.yaml",
    },
    direct: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/blackmatrix7/ios_rule_script@master/rule/Clash/Direct/Direct.yaml`,
      path: "./ruleset/direct.yaml",
    },
    private: {
      ...ruleProviderCommon,
      behavior: "domain",
      url: `${CDN_PREFIX}/Loyalsoldier/clash-rules@release/private.txt`,
      path: "./ruleset/private.yaml",
    },
    cncidr: {
      ...ruleProviderCommon,
      behavior: "ipcidr",
      url: `${CDN_PREFIX}/Loyalsoldier/clash-rules@release/cncidr.txt`,
      path: "./ruleset/cncidr.yaml",
    },
    lancidr: {
      ...ruleProviderCommon,
      behavior: "ipcidr",
      url: `${CDN_PREFIX}/Loyalsoldier/clash-rules@release/lancidr.txt`,
      path: "./ruleset/lancidr.yaml",
    },
    applications: {
      ...ruleProviderCommon,
      behavior: "classical",
      url: `${CDN_PREFIX}/Loyalsoldier/clash-rules@release/applications.txt`,
      path: "./ruleset/applications.yaml",
    },
    AD: {
      ...ruleProviderCommon,
      behavior: "domain",
      url: `${CDN_PREFIX}/earoftoast/clash-rules@main/AD.yaml`,
      path: "./rules/AD.yaml",
    },
    EasyList: {
      ...ruleProviderCommon,
      behavior: "domain",
      url: `${CDN_PREFIX}/earoftoast/clash-rules@main/EasyList.yaml`,
      path: "./rules/EasyList.yaml",
    },
    EasyListChina: {
      ...ruleProviderCommon,
      behavior: "domain",
      url: `${CDN_PREFIX}/earoftoast/clash-rules@main/EasyListChina.yaml`,
      path: "./rules/EasyListChina.yaml",
    },
    EasyPrivacy: {
      ...ruleProviderCommon,
      behavior: "domain",
      url: `${CDN_PREFIX}/earoftoast/clash-rules@main/EasyPrivacy.yaml`,
      path: "./rules/EasyPrivacy.yaml",
    },
    ProgramAD: {
      ...ruleProviderCommon,
      behavior: "domain",
      url: `${CDN_PREFIX}/earoftoast/clash-rules@main/ProgramAD.yaml`,
      path: "./rules/ProgramAD.yaml",
    },
  };

  config["rule-providers"] = ruleProviders;
  config["rules"] = rules;

  return config;
}

// 国家/地区匹配表（按优先级顺序首次命中单桶归类；英文缩写均采用非字母边界，避免误杀协议/品牌名或漏掉 US01/HK01）
const countryRegions = [
  { code: "HK", name: "香港", icon: `${ICON_BASE}/flags/hk.svg`, regex: /(香港|Hong\s?Kong|🇭🇰|(?:^|[^a-zA-Z])HK(?![a-zA-Z]))(?!.*(中国|China|PRC|🇨🇳|(?:^|[^a-zA-Z])CN(?![a-zA-Z2])))/i },
  { code: "TW", name: "台湾", icon: `${ICON_BASE}/flags/tw.svg`, regex: /(台湾|台灣|Taiwan|🇹🇼|(?:^|[^a-zA-Z])TW(?![a-zA-Z]))(?!.*(中国|China|PRC|🇨🇳|(?:^|[^a-zA-Z])CN(?![a-zA-Z2])|Networks))/i },
  { code: "SG", name: "新加坡", icon: `${ICON_BASE}/flags/sg.svg`, regex: /(新加坡|狮城|獅城|Singapore|🇸🇬|(?:^|[^a-zA-Z])SG(?![a-zA-Z]))/i },
  { code: "JP", name: "日本", icon: `${ICON_BASE}/flags/jp.svg`, regex: /(日本|Japan|东京|東京|大阪|🇯🇵|(?:^|[^a-zA-Z])JP(?![a-zA-Z]))/i },
  { code: "US", name: "美国", icon: `${ICON_BASE}/flags/us.svg`, regex: /(美国|美國|洛杉矶|圣何塞|硅谷|西雅图|纽约|United\s?States|America|🇺🇸|(?:^|[^a-zA-Z])USA?(?![a-zA-Z]))/i },
  { code: "KR", name: "韩国", icon: `${ICON_BASE}/flags/kr.svg`, regex: /(韩国|韓國|首尔|首爾|Korea|South\s?Korea|🇰🇷|(?:^|[^a-zA-Z])KR(?![a-zA-Z]))/i },
  { code: "UK", name: "英国", icon: `${ICON_BASE}/flags/gb.svg`, regex: /(英国|英國|伦敦|United\s?Kingdom|Britain|Great\s?Britain|🇬🇧|(?:^|[^a-zA-Z])(?:UK|GB)(?![a-zA-Z]))/i },
  { code: "DE", name: "德国", icon: `${ICON_BASE}/flags/de.svg`, regex: /(德国|德國|法兰克福|Germany|🇩🇪|(?:^|[^a-zA-Z])DE(?![a-zA-Z]))/i },
  { code: "CA", name: "加拿大", icon: `${ICON_BASE}/flags/ca.svg`, regex: /(加拿大|Canada|🇨🇦|(?:^|[^a-zA-Z])CA(?![a-zA-Z]))/i },
  { code: "AU", name: "澳大利亚", icon: `${ICON_BASE}/flags/au.svg`, regex: /(澳大利亚|澳洲|Australia|🇦🇺|(?:^|[^a-zA-Z])AU(?![a-zA-Z]))/i },
  { code: "FR", name: "法国", icon: `${ICON_BASE}/flags/fr.svg`, regex: /(法国|法國|巴黎|France|🇫🇷|(?:^|[^a-zA-Z])FR(?![a-zA-Z]))/i },
  { code: "NL", name: "荷兰", icon: `${ICON_BASE}/flags/nl.svg`, regex: /(荷兰|荷蘭|阿姆斯特丹|Netherlands|🇳🇱|(?:^|[^a-zA-Z])NL(?![a-zA-Z]))/i },
  { code: "RU", name: "俄罗斯", icon: `${ICON_BASE}/flags/ru.svg`, regex: /(俄罗斯|俄羅斯|莫斯科|Russia|🇷🇺|(?:^|[^a-zA-Z])RU(?![a-zA-Z]))/i },
  { code: "IN", name: "印度", icon: `${ICON_BASE}/flags/in.svg`, regex: /(印度(?!尼西亚)|India|🇮🇳)/i },
  { code: "BR", name: "巴西", icon: `${ICON_BASE}/flags/br.svg`, regex: /(巴西|Brazil|🇧🇷|(?:^|[^a-zA-Z])BR(?![a-zA-Z]))/i },
  { code: "IT", name: "意大利", icon: `${ICON_BASE}/flags/it.svg`, regex: /(意大利|Italy|🇮🇹)/i },
  { code: "CH", name: "瑞士", icon: `${ICON_BASE}/flags/ch.svg`, regex: /(瑞士|Switzerland|🇨🇭)/i },
  { code: "SE", name: "瑞典", icon: `${ICON_BASE}/flags/se.svg`, regex: /(瑞典|Sweden|🇸🇪|(?:^|[^a-zA-Z])SE(?![a-zA-Z]))/i },
  { code: "NO", name: "挪威", icon: `${ICON_BASE}/flags/no.svg`, regex: /(挪威|Norway|🇳🇴)/i },
  { code: "MY", name: "马来西亚", icon: `${ICON_BASE}/flags/my.svg`, regex: /(马来西亚|馬來西亞|Malaysia|🇲🇾|(?:^|[^a-zA-Z])MY(?![a-zA-Z]))/i },
  { code: "VN", name: "越南", icon: `${ICON_BASE}/flags/vn.svg`, regex: /(越南|Vietnam|🇻🇳|(?:^|[^a-zA-Z])VN(?![a-zA-Z]))/i },
  { code: "PH", name: "菲律宾", icon: `${ICON_BASE}/flags/ph.svg`, regex: /(菲律宾|菲律賓|Philippines|🇵🇭|(?:^|[^a-zA-Z])PH(?![a-zA-Z]))/i },
  { code: "TH", name: "泰国", icon: `${ICON_BASE}/flags/th.svg`, regex: /(泰国|泰國|Thailand|🇹🇭|(?:^|[^a-zA-Z])TH(?![a-zA-Z]))/i },
  { code: "ID", name: "印度尼西亚", icon: `${ICON_BASE}/flags/id.svg`, regex: /(印度尼西亚|印尼|Indonesia|🇮🇩)/i },
  { code: "AR", name: "阿根廷", icon: `${ICON_BASE}/flags/ar.svg`, regex: /(阿根廷|Argentina|🇦🇷)/i },
  { code: "NG", name: "尼日利亚", icon: `${ICON_BASE}/flags/ng.svg`, regex: /(尼日利亚|Nigeria|🇳🇬|(?:^|[^a-zA-Z])NG(?![a-zA-Z]))/i },
  { code: "TR", name: "土耳其", icon: `${ICON_BASE}/flags/tr.svg`, regex: /(土耳其|Turkey|Türkiye|🇹🇷)/i },
  { code: "ES", name: "西班牙", icon: `${ICON_BASE}/flags/es.svg`, regex: /(西班牙|Spain|🇪🇸)/i },
  { code: "AT", name: "奥地利", icon: `${ICON_BASE}/flags/at.svg`, regex: /(奥地利|Austria|🇦🇹)/i },
  { code: "MX", name: "墨西哥", icon: `${ICON_BASE}/flags/mx.svg`, regex: /(墨西哥|Mexico|🇲🇽|(?:^|[^a-zA-Z])MX(?![a-zA-Z]))/i },
  { code: "EE", name: "爱沙尼亚", icon: `${ICON_BASE}/flags/ee.svg`, regex: /(爱沙尼亚|Estonia|🇪🇪)/i },
  { code: "PL", name: "波兰", icon: `${ICON_BASE}/flags/pl.svg`, regex: /(波兰|波蘭|Poland|🇵🇱|(?:^|[^a-zA-Z])PL(?![a-zA-Z]))/i },
  { code: "IR", name: "伊朗", icon: `${ICON_BASE}/flags/ir.svg`, regex: /(伊朗|Iran|🇮🇷)/i },
  { code: "ZA", name: "南非", icon: `${ICON_BASE}/flags/za.svg`, regex: /(南非|South\s?Africa|🇿🇦|(?:^|[^a-zA-Z])ZA(?![a-zA-Z]))/i },
  { code: "CO", name: "哥伦比亚", icon: `${ICON_BASE}/flags/co.svg`, regex: /(哥伦比亚|Colombia|🇨🇴)/i },
  { code: "SA", name: "沙特阿拉伯", icon: `${ICON_BASE}/flags/sa.svg`, regex: /(沙特阿拉伯|沙特|Saudi\s?Arabia|🇸🇦|(?:^|[^a-zA-Z])SA(?![a-zA-Z]))/i },
  { code: "CL", name: "智利", icon: `${ICON_BASE}/flags/cl.svg`, regex: /(智利|Chile|🇨🇱|(?:^|[^a-zA-Z])CL(?![a-zA-Z]))/i },
  // 中国节点放在末尾，避免误抢带 CN2/中国优化 字样的港台海外节点
  { code: "CN", name: "中国", icon: `${ICON_BASE}/flags/cn.svg`, regex: /^(?!.*(CN_d|CN2)).*(中国|China|PRC|🇨🇳|(?:^|[^a-zA-Z])CN(?![a-zA-Z2]))/i },
];

// 各策略组健康检查地址（均使用轻量 200/204 端点，避免 403/404 与风控）
function getTestUrlForGroup(groupName) {
  switch (groupName) {
    case "Apple":
      return "https://captive.apple.com/hotspot-detect.html";
    case "Github":
      return "https://github.com/favicon.ico";
    case "ChatGPT":
    case "Claude":
      return "https://cp.cloudflare.com/generate_204";
    case "Microsoft":
    case "OneDrive":
      return "http://www.msftconnecttest.com/connecttest.txt";
    case "YouTube":
    case "Telegram":
    case "X.com":
    case "Google":
    default:
      return DEFAULT_TEST_URL;
  }
}

// 各策略组图标（统一轻量 SVG + 彩色深浅色通用 GitHub 图标）
function getIconForGroup(groupName) {
  switch (groupName) {
    case "Telegram":
      return `${ICON_BASE}/telegram.svg`;
    case "X.com":
      // clash-verge-rev 官方仅有旧蓝鸟 twitter.svg，改用纯黑 X 标（若用深色主题可换 Qure 银灰版: ${CDN_PREFIX}/Koolson/Qure@master/IconSet/Color/X.png）
      return `${CDN_PREFIX}/shindgewongxj/WHATSINStash@main/icon/x.png`;
    case "YouTube":
      return `${ICON_BASE}/youtube.svg`;
    case "ChatGPT":
      return `${ICON_BASE}/chatgpt.svg`;
    case "Claude":
      return `${ICON_BASE}/claude.svg`;
    case "Github":
      // clash-verge-rev 官方 github.svg 为无填色纯黑路径，暗色模式不可见，此处改用彩色版 PNG
      return `${CDN_PREFIX}/Koolson/Qure@master/IconSet/Color/GitHub.png`;
    case "Apple":
      return `${ICON_BASE}/apple.svg`;
    case "Google":
      return `${ICON_BASE}/google.svg`;
    case "Microsoft":
      return `${ICON_BASE}/microsoft.svg`;
    case "OneDrive":
      return `${ICON_BASE}/onedrive.svg`;
    case "漏网之鱼":
      return `${ICON_BASE}/fish.svg`;
    case "广告拦截":
      return `${ICON_BASE}/block.svg`;
    default:
      return "";
  }
}

// 国家/地区缩写转国旗 Emoji 特例映射
const CODE_ALIAS = {
  UK: "GB",
};

function codeToFlag(cc) {
  const code = (CODE_ALIAS[cc] || cc).toUpperCase();
  return [...code]
    .map((ch) => String.fromCodePoint(ch.charCodeAt(0) + 0x1f1e6 - 0x41))
    .join("");
}

// 重写策略组
function overwriteProxyGroups(params, rawProxies, proxyProviders) {
  const allProxyNames = rawProxies.map((e) => e.name);
  const useProvidersOnly = allProxyNames.length === 0 && proxyProviders.length > 0;

  // 过滤机场信息提示类节点（流量/到期/官网等），统一用于所有分组与测速
  const keywordsToFilter = [
    "流量",
    "订阅",
    "到期",
    "重置",
    "过滤",
    "官网",
    "建议",
    "剩余",
    "套餐",
    "过期",
    "网址",
    "维护",
  ];
  const filterRegex = new RegExp(keywordsToFilter.join("|"));

  const validProxies = allProxyNames.filter((name) => !filterRegex.test(name));
  const fallbackProxies = validProxies.length > 0 ? validProxies : allProxyNames.length > 0 ? allProxyNames : ["DIRECT"];

  // 单桶互斥归类：按 countryRegions 顺序首次命中即归桶，不重复、不混入信息提示节点
  const regionProxiesMap = new Map();
  const otherProxies = [];

  for (const name of validProxies) {
    let matchedCode = null;
    for (const region of countryRegions) {
      if (region.regex.test(name)) {
        matchedCode = region.code;
        break;
      }
    }
    if (matchedCode) {
      if (!regionProxiesMap.has(matchedCode)) {
        regionProxiesMap.set(matchedCode, []);
      }
      regionProxiesMap.get(matchedCode).push(name);
    } else {
      otherProxies.push(name);
    }
  }

  const matchedRegions = countryRegions.filter((region) => regionProxiesMap.has(region.code));

  // 各地区自动测速组（附上对应国旗图标，去掉多余前导空格，启用 lazy）
  const autoProxyGroups = matchedRegions.map((region) => ({
    ...groupBaseOption,
    name: `AUTO - ${codeToFlag(region.code)} ${region.code}`,
    type: "url-test",
    tolerance: 50,
    icon: region.icon,
    proxies: regionProxiesMap.get(region.code),
    hidden: true,
  }));

  let otherAutoProxyGroup = null;
  if (otherProxies.length > 0) {
    otherAutoProxyGroup = {
      ...groupBaseOption,
      name: "其它 - 自动选择",
      type: "url-test",
      tolerance: 50,
      icon: `${ICON_BASE}/guard.svg`,
      proxies: otherProxies,
      hidden: true,
    };
  }

  const appGroups = [
    "Telegram",
    "YouTube",
    "ChatGPT",
    "Claude",
    "Google",
    "X.com",
    "Github",
    "Microsoft",
    "OneDrive",
    "Apple",
  ];

  // 兼容纯 proxy-providers 订阅（无内联 proxies 时改用 use 字段挂载）
  const baseNodeBinding = useProvidersOnly
    ? { use: proxyProviders, "exclude-filter": keywordsToFilter.join("|") }
    : { proxies: fallbackProxies };

  const groups = [
    {
      name: PROXY_NAME,
      type: "select",
      url: DEFAULT_TEST_URL,
      icon: `${ICON_BASE}/adjust.svg`,
      proxies: ["自动选择", "手动选择", "负载均衡 (散列)", "负载均衡 (轮询)", "DIRECT"],
    },

    {
      name: "手动选择",
      type: "select",
      icon: `${ICON_BASE}/link.svg`,
      ...baseNodeBinding,
    },

    {
      name: "自动选择",
      type: "select",
      icon: `${ICON_BASE}/speed.svg`,
      proxies: [
        "ALL - AUTO",
        ...autoProxyGroups.map((group) => group.name),
        otherAutoProxyGroup ? otherAutoProxyGroup.name : null,
      ].filter(Boolean),
    },

    {
      ...groupBaseOption,
      name: "负载均衡 (散列)",
      type: "load-balance",
      icon: `${ICON_BASE}/balance.svg`,
      strategy: "consistent-hashing",
      ...baseNodeBinding,
      hidden: true,
    },

    {
      ...groupBaseOption,
      name: "负载均衡 (轮询)",
      type: "load-balance",
      icon: `${ICON_BASE}/merry_go.svg`,
      strategy: "round-robin",
      ...baseNodeBinding,
      hidden: true,
    },

    {
      ...groupBaseOption,
      name: "ALL - AUTO",
      type: "url-test",
      tolerance: 50,
      icon: `${ICON_BASE}/speed.svg`,
      ...baseNodeBinding,
      hidden: true,
    },

    ...appGroups.map((groupName) => ({
      name: groupName,
      type: "select",
      url: getTestUrlForGroup(groupName),
      icon: getIconForGroup(groupName),
      ...(useProvidersOnly ? { use: proxyProviders, "exclude-filter": keywordsToFilter.join("|") } : {}),
      proxies: [
        PROXY_NAME,
        "DIRECT",
        `ALL - AUTO - ${groupName}`,
        ...matchedRegions.map((region) => `AUTO - ${codeToFlag(region.code)} ${region.code} - ${groupName}`),
        ...(useProvidersOnly ? [] : validProxies),
      ],
    })),

    {
      name: "漏网之鱼",
      type: "select",
      proxies: [PROXY_NAME, "DIRECT"],
      icon: getIconForGroup("漏网之鱼"),
    },

    {
      name: "广告拦截",
      type: "select",
      proxies: ["REJECT", "DIRECT", PROXY_NAME],
      icon: getIconForGroup("广告拦截"),
    },
  ];

  // 各应用专属隐藏测速组（均启用 lazy: true 与轻量测速端点）
  const websiteSpecificAutoGroups = appGroups.flatMap((groupName) => {
    const testUrl = getTestUrlForGroup(groupName);
    return [
      {
        ...groupBaseOption,
        name: `ALL - AUTO - ${groupName}`,
        type: "url-test",
        url: testUrl,
        tolerance: 50,
        ...baseNodeBinding,
        hidden: true,
      },
      ...matchedRegions.map((region) => ({
        ...groupBaseOption,
        name: `AUTO - ${codeToFlag(region.code)} ${region.code} - ${groupName}`,
        type: "url-test",
        url: testUrl,
        tolerance: 50,
        icon: region.icon,
        proxies: regionProxiesMap.get(region.code),
        hidden: true,
      })),
    ];
  });

  if (otherAutoProxyGroup) {
    autoProxyGroups.push(otherAutoProxyGroup);
  }

  groups.push(...autoProxyGroups);
  groups.push(...websiteSpecificAutoGroups);
  params["proxy-groups"] = groups;
}
