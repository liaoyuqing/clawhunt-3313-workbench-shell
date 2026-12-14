import { useMemo, useState } from 'react';
import { Button, Tag } from 'tdesign-react';
import 'tdesign-react/es/style/index.css';
import { readRuntimeConfig } from './config';

const NAV_ITEMS = ['概览', '会员企业', '资源对接', '商机流转'] as const;

const METRICS = [
  { label: '在册会员', value: '96', unit: '家', trend: '本月新增 4 家' },
  { label: '待跟进商机', value: '23', unit: '条', trend: '其中 6 条今日到期' },
  { label: '可用空间', value: '12', unit: '间', trend: '周末预订率 78%' },
  { label: 'SOP 完成率', value: '87', unit: '%', trend: '较上周 +5%' },
];

const ACTIVITIES = [
  { time: '09:20', text: '星桥科技提交了「产业资源对接」意向单', tag: '商机' },
  { time: '10:05', text: '云栖材料完成会员空间续约材料上传', tag: '会员' },
  { time: '11:40', text: '招商一组更新了本周拜访计划', tag: '招商' },
  { time: '14:15', text: '知识库新增《空间预订 SOP》第 3 版', tag: '知识库' },
];

function formatBuildTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export default function App() {
  const config = useMemo(() => readRuntimeConfig(), []);
  const [activeNav, setActiveNav] = useState<(typeof NAV_ITEMS)[number]>('概览');

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            MS
          </span>
          <div>
            <h1>会员空间 · 工作台</h1>
            <p className="brand-sub">私有化部署 · 单镜像多环境</p>
          </div>
        </div>
        <div className="topbar-meta">
          <span className="env-chip">环境配置已在启动时注入</span>
          <span className="user-chip">运营管理员</span>
        </div>
      </header>

      <nav className="nav" aria-label="工作台导航">
        {NAV_ITEMS.map((item) => (
          <button
            key={item}
            type="button"
            className={item === activeNav ? 'nav-item is-active' : 'nav-item'}
            onClick={() => setActiveNav(item)}
          >
            {item}
          </button>
        ))}
      </nav>

      <main className="content">
        <section className="hero">
          <div>
            <h2>今日工作台</h2>
            <p>会员数据、资源对接与商机流转的汇总视图。以下数据均为演示用虚构数据。</p>
          </div>
          <Button theme="primary" size="large">
            新建商机
          </Button>
        </section>

        <section className="metrics" aria-label="关键指标">
          {METRICS.map((metric) => (
            <article className="metric-card" key={metric.label}>
              <span className="metric-label">{metric.label}</span>
              <strong className="metric-value">
                {metric.value}
                <em>{metric.unit}</em>
              </strong>
              <span className="metric-trend">{metric.trend}</span>
            </article>
          ))}
        </section>

        <div className="columns">
          <section className="panel">
            <header className="panel-head">
              <h3>最新动态</h3>
              <span className="panel-hint">{activeNav}视图</span>
            </header>
            <ul className="activity-list">
              {ACTIVITIES.map((activity) => (
                <li key={activity.time + activity.text}>
                  <span className="activity-time">{activity.time}</span>
                  <span className="activity-text">{activity.text}</span>
                  <Tag theme="primary" variant="light">
                    {activity.tag}
                  </Tag>
                </li>
              ))}
            </ul>
          </section>

          <section className="panel" aria-label="运行时配置">
            <header className="panel-head">
              <h3>运行时配置</h3>
              <span className="panel-hint">来自容器启动时生成的 config.js</span>
            </header>
            <dl className="config-list">
              <div>
                <dt>API 地址</dt>
                <dd data-testid="config-api-base">{config.apiBase || '未配置（跟随同源）'}</dd>
              </div>
              <div>
                <dt>部署路径</dt>
                <dd>{config.basePath}</dd>
              </div>
              <div>
                <dt>空闲超时</dt>
                <dd>{config.idleTimeoutMinutes} 分钟</dd>
              </div>
              <div>
                <dt>遥测</dt>
                <dd>{config.telemetryEnabled ? '已启用' : '未启用'}</dd>
              </div>
            </dl>
            <p className="config-note">
              配置键仅来自白名单环境变量；同一镜像更换 APP_API_BASE 即可切换环境。
            </p>
          </section>
        </div>
      </main>

      <footer className="footer" data-testid="app-footer">
        <span>
          会员空间工作台 · v{__APP_VERSION__} · 构建于 {formatBuildTime(__APP_BUILD_TIME__)}
        </span>
        <span className="footer-note">全部静态资源本地托管，无外部 CDN 依赖</span>
      </footer>
    </div>
  );
}
