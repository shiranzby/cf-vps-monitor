import React from 'react';
import { Link } from 'react-router-dom';
import { Box, Card, IconButton, Tooltip } from '@radix-ui/themes';
import {
  ArrowDown,
  ArrowUp,
  BarChart2,
  Calendar,
  CircleDollarSign,
  Cpu,
  Database,
  ExternalLink,
  Gauge,
  Globe,
  HardDrive,
  MemoryStick,
  RefreshCw,
} from 'lucide-react';
import Flag from './Flag';
import MiniPingChartFloat from './MiniPingChartFloat';
import {
  diskUsagePresentation,
  formatLastReport,
  formatMetricBytes,
  formatMetricSpeed,
  formatMetricUptime,
  metricNumber,
  resourceUsage,
  type NodeStatus,
} from '../utils/nodeMetrics';
import { formatTrafficLimitLabel, parseBandwidthLimit, parseTrafficLimitType } from '../utils/traffic';
import { ClientInfo, LiveRecord } from '../types';
import { getOSDisplay } from '../utils/osIcon';
import { useIsMobile } from '../hooks/useIsMobile';
import { formatCpuCardLabel, formatCpuSpec } from '../utils/cpuFormat';
import { formatBillingCycle } from '../utils/billing';
import {
  formatCompactTrafficBytes,
  formatExpiryShort,
  formatUptimeDays,
  getTrafficResetDays,
  type PingTaskCardSummary,
} from '../utils/pingCardSummary';

import { type KkceNodeSummary } from '../hooks/useKkceSummaries';

interface NodeCardProps {
  client: ClientInfo;
  live?: Partial<LiveRecord>;
  online: boolean;
  status?: NodeStatus;
  lastReportTime?: number;
  includeHidden?: boolean;
  pingSummaries?: PingTaskCardSummary[];
  kkceSummary?: KkceNodeSummary | null;
}

function kkceTone(ms: number | null | undefined): 'good' | 'warn' | 'bad' | 'muted' {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'muted';
  if (ms < 80) return 'good';
  if (ms < 160) return 'warn';
  return 'bad';
}

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatMetricPercentParts(value: number | null): { num: string; unit: string } {
  if (value === null) return { num: '—', unit: '' };
  const clamped = clampPercent(value);
  const formatted = clamped < 10 ? clamped.toFixed(2) : clamped < 100 ? clamped.toFixed(1) : '100';
  return { num: formatted, unit: '%' };
}

function splitSpeedValue(speedStr: string): { num: string; unit: string } {
  if (!speedStr || speedStr === '—') return { num: '—', unit: '' };
  const parts = speedStr.trim().split(/\s+/);
  if (parts.length >= 2) {
    return { num: parts[0], unit: parts.slice(1).join(' ') };
  }
  return { num: speedStr, unit: '' };
}

function SegmentedBar({
  percent,
  segments = 16,
  tone,
}: {
  percent: number | null;
  segments?: number;
  tone: 'blue' | 'purple' | 'orange' | 'pink' | 'green' | 'amber' | 'red';
}) {
  const filled =
    percent === null
      ? 0
      : percent <= 0
        ? 0
        : Math.max(1, Math.min(segments, Math.round((clampPercent(percent) / 100) * segments)));

  return (
    <div className={`nc-seg-bar is-${tone}`} aria-hidden="true">
      {Array.from({ length: segments }, (_, index) => (
        <span
          key={index}
          className={`nc-seg-cell${index < filled ? ' is-filled' : ''}`}
        />
      ))}
    </div>
  );
}

const NODE_CONSOLE_URL_MAP: Record<string, string> = {
  'hk-nat-vps': 'https://hk.shyvps.cc.cd/',
  'hz-vps': 'https://hz.shyvps.cc.cd/',
  'sg-vps': 'https://sg.shyvps.cc.cd/',
  'us-oregon-vps': 'https://oregon.shyvps.cc.cd/',
  'oregon-vps': 'https://oregon.shyvps.cc.cd/',
  'us-iowa-vps': 'https://iowa.shyvps.cc.cd/',
  'iowa-vps': 'https://iowa.shyvps.cc.cd/',
  'us-sc-vps': 'https://sc.shyvps.cc.cd/',
  'sc-vps': 'https://sc.shyvps.cc.cd/',
  'jp-nat-vps': 'https://jp.shyvps.cc.cd/',
  'jp-vps': 'https://jp.shyvps.cc.cd/',
};

function resolveNodeConsoleUrl(client: ClientInfo): string | null {
  const remark = String(client.public_remark || '');
  const urlMatch = remark.match(/https?:\/\/[^\s,;|]+/i);
  if (urlMatch) return urlMatch[0];
  const key = String(client.name || '').trim().toLowerCase();
  return NODE_CONSOLE_URL_MAP[key] || null;
}

function NodePricePill({
  price,
  billing_cycle,
  currency,
  expired_at: _expiredAt,
  showExpiry: _showExpiry,
}: {
  price?: number;
  billing_cycle?: number;
  currency?: string;
  expired_at?: string | number;
  showExpiry?: boolean;
}) {
  const isFree = price === undefined || price === 0 || price === -1;
  const cycleLabel = formatBillingCycle(billing_cycle);
  const symbol = currency || '$';
  const label = isFree ? '免费' : cycleLabel ? `${symbol}${price}/${cycleLabel}` : `${symbol}${price}`;

  return (
    <span className={`nc-price-pill${isFree ? ' is-free' : ''}`}>
      <CircleDollarSign size={13} />
      <span>{label}</span>
    </span>
  );
}

export default function NodeCard({
  client,
  live,
  online,
  status,
  lastReportTime,
  includeHidden = false,
  pingSummaries = [],
  kkceSummary = null,
}: NodeCardProps) {
  const isMobile = useIsMobile();
  const defaultLive: Partial<LiveRecord> = {
    temp: null,
  };
  const d = live || defaultLive;
  const nodeStatus = status ?? (online ? 'online' : 'offline');
  const isOffline = nodeStatus === 'offline';

  const cpuPct = metricNumber(d.cpu);
  const memory = resourceUsage(d.ram, d.ram_total, client.mem_total);
  const disk = diskUsagePresentation(d, client.disk_total);
  const memPct = memory.percent;
  const diskPct = disk.percent;
  const rawLoadVal = metricNumber(d.load);
  const cpuCores = Math.max(1, Number(client.cpu_cores) || 1);
  const loadEstimated = rawLoadVal === null && online && cpuPct !== null;
  const loadVal = rawLoadVal !== null
    ? rawLoadVal
    : loadEstimated
      ? Number(((cpuPct / 100) * cpuCores).toFixed(2))
      : null;
  const loadPct = loadVal !== null ? clampPercent((loadVal / cpuCores) * 100) : null;

  const totalUp = metricNumber(d.net_total_up);
  const totalDown = metricNumber(d.net_total_down);
  const uploadSpeed = splitSpeedValue(formatMetricSpeed(d.net_out));
  const downloadSpeed = splitSpeedValue(formatMetricSpeed(d.net_in));

  const osConfig = getOSDisplay(client.os || '');
  const uptimeLabel = formatMetricUptime(d.uptime);
  const uptimeShort = formatUptimeDays(metricNumber(d.uptime));
  const expiryShort = formatExpiryShort(client.expired_at);

  const memDetail = `${formatMetricBytes(memory.used)} / ${formatMetricBytes(memory.total)}`;
  const diskDetail = disk.detail;
  const cpuDetail = formatCpuCardLabel(client.cpu_name, client.cpu_cores);
  const cpuTitle = formatCpuSpec(client.cpu_name, client.cpu_cores);

  const hasIpv4 = Boolean(client.has_ipv4 || client.ipv4);
  const hasIpv6 = Boolean(client.has_ipv6 || client.ipv6);

  const trafficUsed = (() => {
    if (!client.traffic_limit || client.traffic_limit <= 0) return null;
    const type = parseTrafficLimitType(client.traffic_limit_type);
    switch (type) {
      case 'max':
        return totalUp === null || totalDown === null ? null : Math.max(totalUp, totalDown);
      case 'min':
        return totalUp === null || totalDown === null ? null : Math.min(totalUp, totalDown);
      case 'up':
        return totalUp;
      case 'down':
        return totalDown;
      case 'sum':
      default:
        return totalUp === null || totalDown === null ? null : totalUp + totalDown;
    }
  })();

  const hasQuota = Boolean(client.traffic_limit && client.traffic_limit > 0);
  const trafficPct =
    hasQuota && trafficUsed !== null ? clampPercent((trafficUsed / client.traffic_limit) * 100) : null;
  const trafficRemaining =
    hasQuota && trafficUsed !== null ? Math.max(0, client.traffic_limit - trafficUsed) : null;
  const resetDays = hasQuota ? getTrafficResetDays(client.traffic_reset_day, client.expired_at) : null;
  const bandwidthLimit = parseBandwidthLimit(client.traffic_limit_type);
  const trafficLimitLabel = formatTrafficLimitLabel(client.traffic_limit, client.traffic_limit_type);
  const quotaBarTone: 'green' | 'amber' | 'red' =
    trafficPct !== null && trafficPct >= 95
      ? 'red'
      : trafficPct !== null && trafficPct >= 80
        ? 'amber'
        : 'green';

  const cpuParts = formatMetricPercentParts(cpuPct);
  const memParts = formatMetricPercentParts(memPct);
  const diskParts = formatMetricPercentParts(diskPct);
  const consoleUrl = resolveNodeConsoleUrl(client);

  const handleCardLinkClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-node-card-action="true"]')) {
      event.preventDefault();
    }
  };

  return (
    <Card
      className={`node-card nc-v2-card${isOffline ? ' is-offline' : ''}`}
      style={{ width: '100%', margin: '0 auto', opacity: online ? 1 : 0.78 }}
      id={client.uuid}
    >
      <Link
        className="node-card-link"
        to={`/instance/${client.uuid}`}
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onClick={handleCardLinkClick}
        style={{ textDecoration: 'none', color: 'inherit' }}
      >
        <div className="nc-v2-body">
          {/* 1. Header: Flag + Name + Chart Action + OS Icon */}
          <div className="nc-v2-header">
            <div className="nc-v2-title-group">
              <span
                className="node-card-corner-flag nc-v2-flag"
                data-monitor-role="node-region-flag"
                role="img"
                aria-label={`服务器归属地 ${client.region || '未知'}`}
                title={client.region || '未知'}
              >
                <Flag region={client.region} size={isMobile ? 18 : 20} />
              </span>
              <span className="nc-v2-name" title={client.name}>
                {client.name}
              </span>
            </div>

            <div className="nc-v2-header-actions">
              {d.message && (
                <Box
                  className="nc-v2-alert-dot"
                  title={d.message}
                >
                  !
                </Box>
              )}
              <MiniPingChartFloat
                uuid={client.uuid}
                chartWidth={460}
                chartHeight={260}
                limit={360}
                rangeHours={4}
                includeHidden={includeHidden}
                trigger={
                  <IconButton
                    className="node-card-action nc-v2-icon-btn"
                    data-node-card-action="true"
                    variant="ghost"
                    size="1"
                    aria-label="查看 Ping 延迟"
                    title="查看 Ping 延迟走势"
                  >
                    <BarChart2 size={16} />
                  </IconButton>
                }
              />
              <Tooltip content={osConfig.name} side="top">
                <span className="nc-v2-os-icon">
                  <img src={osConfig.image} alt={osConfig.name} width={18} height={18} />
                </span>
              </Tooltip>
            </div>
          </div>

          {/* 1b. Sub-header: V4 / V6 pills + offline indicator */}
          <div className="nc-v2-subrow">
            <div className="nc-v2-ip-pills">
              {hasIpv4 && <span className="nc-v2-ip-pill">V4</span>}
              {hasIpv6 && <span className="nc-v2-ip-pill">V6</span>}
              {isOffline && (
                <span
                  className="nc-v2-status-pill is-offline"
                  title={`最后上报 ${formatLastReport(lastReportTime)}`}
                >
                  离线
                </span>
              )}
            </div>
            {client.region && (
              <span className="nc-v2-region" title={client.region}>
                {client.region}
              </span>
            )}
          </div>

          {/* 2. 2x2 Resource Segmented Grid: CPU / RAM / Disk / Load */}
          <div className="nc-v2-metrics-grid">
            <div className="nc-v2-metric-item" title={cpuTitle}>
              <div className="nc-v2-metric-head">
                <span className="nc-v2-metric-label">
                  <Cpu size={14} />
                  CPU
                </span>
                <span className="nc-v2-metric-val">
                  <strong>{cpuParts.num}</strong>
                  {cpuParts.unit && <small>{cpuParts.unit}</small>}
                </span>
              </div>
              <div className="nc-v2-metric-sub" title={cpuTitle}>
                {cpuDetail}
              </div>
              <SegmentedBar percent={cpuPct} segments={16} tone="blue" />
            </div>

            <div className="nc-v2-metric-item" title={memDetail}>
              <div className="nc-v2-metric-head">
                <span className="nc-v2-metric-label">
                  <MemoryStick size={14} />
                  内存
                </span>
                <span className="nc-v2-metric-val">
                  <strong>{memParts.num}</strong>
                  {memParts.unit && <small>{memParts.unit}</small>}
                </span>
              </div>
              <div className="nc-v2-metric-sub">{memDetail}</div>
              <SegmentedBar percent={memPct} segments={16} tone="purple" />
            </div>

            <div
              className="nc-v2-metric-item"
              title={disk.estimated ? `${disk.description} ${disk.sampleLabel}` : diskDetail}
            >
              <div className="nc-v2-metric-head">
                <span className="nc-v2-metric-label">
                  <HardDrive size={14} />
                  {disk.estimated ? '磁盘≈' : '磁盘'}
                </span>
                <span className="nc-v2-metric-val">
                  <strong>{diskParts.num}</strong>
                  {diskParts.unit && <small>{diskParts.unit}</small>}
                </span>
              </div>
              <div className="nc-v2-metric-sub">{diskDetail}</div>
              <SegmentedBar percent={diskPct} segments={16} tone="orange" />
            </div>

            <div
              className="nc-v2-metric-item"
              title={loadEstimated ? 'LXC 容器宿主机 loadavg 穿透，已按容器 CPU 利用率估算负载' : `系统 1 分钟平均负载（${cpuCores} 核）`}
            >
              <div className="nc-v2-metric-head">
                <span className="nc-v2-metric-label">
                  <Gauge size={14} />
                  {loadEstimated ? '负载≈' : '负载'}
                </span>
                <span className="nc-v2-metric-val">
                  <strong>{loadVal !== null ? loadVal.toFixed(2) : '—'}</strong>
                </span>
              </div>
              <div className="nc-v2-metric-sub">
                {loadEstimated ? `容器估算 · ${cpuCores}C` : `1m · ${cpuCores}C`}
              </div>
              <SegmentedBar percent={loadPct} segments={16} tone="pink" />
            </div>
          </div>

          <div className="nc-v2-divider" />

          {/* 3. Network Speed + Outbound/Inbound Totals */}
          <div className="nc-v2-net-grid">
            <div className="nc-v2-net-col">
              <div className="nc-v2-net-speed-row">
                <span className="nc-v2-net-dir is-up">
                  <ArrowUp size={14} />
                  上行
                </span>
                <span className="nc-v2-net-speed">
                  <strong>{uploadSpeed.num}</strong>
                  {uploadSpeed.unit && <small>{uploadSpeed.unit}</small>}
                </span>
              </div>
              <div className="nc-v2-net-live-row">
                <span className={`nc-v2-live-dots${online ? ' is-live' : ''}`} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{online ? '实时' : '离线'}</span>
              </div>
              <div className="nc-v2-net-total-row">
                <span className="nc-v2-net-total-label is-up">
                  <Globe size={14} />
                  出站
                </span>
                <span className="nc-v2-net-total-val">{formatMetricBytes(totalUp)}</span>
              </div>
            </div>

            <div className="nc-v2-net-col">
              <div className="nc-v2-net-speed-row">
                <span className="nc-v2-net-dir is-down">
                  <ArrowDown size={14} />
                  下行
                </span>
                <span className="nc-v2-net-speed">
                  <strong>{downloadSpeed.num}</strong>
                  {downloadSpeed.unit && <small>{downloadSpeed.unit}</small>}
                </span>
              </div>
              <div className="nc-v2-net-live-row">
                <span className={`nc-v2-live-dots${online ? ' is-live' : ''}`} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{online ? '实时' : '离线'}</span>
              </div>
              <div className="nc-v2-net-total-row">
                <span className="nc-v2-net-total-label is-down">
                  <Globe size={14} />
                  入站
                </span>
                <span className="nc-v2-net-total-val">{formatMetricBytes(totalDown)}</span>
              </div>
            </div>
          </div>

          <div className="nc-v2-divider" />

          {/* 4. Traffic Quota Bar */}
          <div className="nc-v2-quota">
            <div className="nc-v2-quota-head">
              <span className="nc-v2-quota-left">
                <Database size={13} />
                {hasQuota ? (
                  <>
                    <span>
                      剩余 {trafficRemaining !== null ? formatCompactTrafficBytes(trafficRemaining) : '—'}
                    </span>
                    {resetDays !== null && <span className="nc-v2-quota-sep">· {resetDays}天后重置</span>}
                  </>
                ) : bandwidthLimit?.value ? (
                  <span>带宽 {bandwidthLimit.value}{bandwidthLimit.unit}</span>
                ) : (
                  <span>{trafficLimitLabel || '流量 无限制'}</span>
                )}
              </span>
              <span className="nc-v2-quota-right">
                {hasQuota
                  ? `${formatMetricBytes(trafficUsed)} / ${formatMetricBytes(client.traffic_limit)}`
                  : '无限制'}
              </span>
            </div>
            <SegmentedBar percent={hasQuota ? trafficPct : 0} segments={24} tone={quotaBarTone} />
          </div>

          {/* 5. Ping Latency & Packet Loss Matrix (rendered when Ping tasks exist) */}
          {pingSummaries.length > 0 && (
            <>
              <div className="nc-v2-divider" />
              <div className="nc-v2-ping-section" data-monitor-role="ping-summary-matrix">
                {pingSummaries.map((item) => (
                  <div className="nc-v2-ping-row" key={item.task.id}>
                    <div className="nc-v2-ping-half">
                      <div className="nc-v2-ping-head">
                        <span className="nc-v2-ping-name" title={`${item.task.label} (${item.task.target})`}>
                          {item.task.label}
                        </span>
                        <span className={`nc-v2-ping-val is-${item.latencyLevel}`}>
                          {item.latestMs !== null ? (
                            <>
                              <strong>{item.latestMs}</strong>
                              <small>ms</small>
                            </>
                          ) : (
                            '—'
                          )}
                        </span>
                      </div>
                      <div className="nc-v2-ping-bars">
                        {item.buckets.map((bucket, idx) => (
                          <span
                            key={idx}
                            className={`nc-v2-ping-bar is-lat-${bucket.latencyLevel}`}
                            title={bucket.label}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="nc-v2-ping-half">
                      <div className="nc-v2-ping-head is-right">
                        <span className={`nc-v2-ping-val is-loss-${item.lossLevel}`}>
                          {item.lossRate !== null ? (
                            <>
                              <strong>{item.lossRate.toFixed(1)}</strong>
                              <small>%</small>
                            </>
                          ) : (
                            '—'
                          )}
                        </span>
                      </div>
                      <div className="nc-v2-ping-bars">
                        {item.buckets.map((bucket, idx) => (
                          <span
                            key={idx}
                            className={`nc-v2-ping-bar is-loss-${bucket.lossLevel}`}
                            title={bucket.label}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {kkceSummary && kkceSummary.cnAvgMs !== null && (() => {
            const cells: Array<{ label: string; ms: number | null }> = [
              { label: '全国', ms: kkceSummary.cnAvgMs },
              { label: '华北', ms: kkceSummary.regions.north?.avgMs ?? null },
              { label: '华东', ms: kkceSummary.regions.east?.avgMs ?? null },
              { label: '华南', ms: kkceSummary.regions.south?.avgMs ?? null },
              { label: '华中', ms: kkceSummary.regions.central?.avgMs ?? null },
              { label: '西南', ms: kkceSummary.regions.southwest?.avgMs ?? null },
              { label: '东北', ms: kkceSummary.regions.northeast?.avgMs ?? null },
              { label: '西北', ms: kkceSummary.regions.northwest?.avgMs ?? null },
            ];
            const measuredText = kkceSummary.measuredAt
              ? new Date(kkceSummary.measuredAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
              : '';
            return (
              <>
                <div className="nc-v2-divider" />
                <div
                  className="nc-kkce-strip"
                  title={`KKCE 全国 ${kkceSummary.cnCount} 测点 · 均延迟 ${kkceSummary.cnAvgMs}ms · 丢包 ${kkceSummary.cnLossPct}%${measuredText ? ` · 更新 ${measuredText}` : ''}`}
                >
                  {cells.map((cell) => (
                    <span key={cell.label} className={`nc-kkce-pill is-${kkceTone(cell.ms)}`}>
                      <span>{cell.label}</span>
                      <strong>{cell.ms !== null ? `${Math.round(cell.ms)}ms` : '—'}</strong>
                    </span>
                  ))}
                </div>
              </>
            );
          })()}

          <div className="nc-v2-divider" />

          {/* 6. Footer: Uptime Days + Expiry Days + Price Pill */}
          <div className="nc-v2-footer">
            <div className="nc-v2-footer-meta">
              <div className="nc-v2-footer-item" title={`在线时长: ${uptimeLabel}`}>
                <span className="nc-v2-footer-label">
                  <RefreshCw size={13} />
                  在线
                </span>
                <span className="nc-v2-footer-val is-uptime">
                  <strong>{uptimeShort.value}</strong>
                  {uptimeShort.unit && <small>{uptimeShort.unit}</small>}
                </span>
              </div>

              <div className="nc-v2-footer-item">
                <span className="nc-v2-footer-label">
                  <Calendar size={13} />
                  到期
                </span>
                <span className={`nc-v2-footer-val is-expiry-${expiryShort.tone}`}>
                  <strong>{expiryShort.value}</strong>
                  {expiryShort.unit && <small>{expiryShort.unit}</small>}
                </span>
              </div>
            </div>

            <div className="nc-v2-footer-tags">
              <NodePricePill
                price={client.price}
                billing_cycle={client.billing_cycle}
                currency={client.currency}
                expired_at={client.expired_at}
                showExpiry
              />
              {consoleUrl && (
                <button
                  type="button"
                  className="nc-console-btn"
                  data-node-card-action="true"
                  title={`打开控制台 (${consoleUrl})`}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    window.open(consoleUrl, '_blank', 'noopener,noreferrer');
                  }}
                >
                  <span>控制台</span>
                  <ExternalLink size={12} />
                </button>
              )}
            </div>
          </div>
        </div>
      </Link>
    </Card>
  );
}
