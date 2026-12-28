/// <reference types="vite/client" />
import { useState } from 'react'
import { BookOpen, Copy } from 'lucide-react'
import quickstart from '../../../../docs/FTW-Agent-Quickstart.txt?raw'
import workflows from '../../../../docs/FTW-Agent-Workflows.txt?raw'

// Both the portable ZIP and this page use the same two source documents.
function topics(text: string, heading: RegExp) {
  const [intro, ...sections] = text.trim().split(heading)
  return { intro, sections: sections.length ? sections : [intro] }
}

const guides = {
  setup: topics(quickstart, /\r?\n(?=\d+\. )/),
  task: topics(workflows, /\r?\n(?=【)/),
}

export function AgentGuide() {
  const [kind, setKind] = useState<'setup' | 'task'>('task')
  const [index, setIndex] = useState(0)
  const [notice, setNotice] = useState('')
  const { intro, sections } = guides[kind]
  const body = sections[index].trim().replace(/^[^\n]*\n/, '').trim()
  const isTask = kind === 'task'

  async function copy() {
    try {
      await navigator.clipboard.writeText(body)
      setNotice(isTask ? '已复制当前模板。请核对目标和操作范围后再交给 Agent。' : '已复制本节内容。')
    } catch {
      setNotice('无法访问剪贴板，请手动选择上方正文并复制。')
    }
  }

  return <section className="panel guide-card guide-connection">
    <h2><BookOpen aria-hidden="true" />Agent 接入指南与任务模板</h2>
    <div className="row-actions">
      <label>资料 <select value={kind} onChange={e => {
        setKind(e.target.value === 'setup' ? 'setup' : 'task')
        setIndex(0)
        setNotice('')
      }}>
        <option value="task">任务模板</option>
        <option value="setup">接入指南</option>
      </select></label>
      <label>主题 <select value={index} onChange={e => { setIndex(Number(e.target.value)); setNotice('') }}>
        {sections.map((text, i) => <option key={i} value={i}>{text.split('\n', 1)[0].trim().replace(/^【|】$/g, '')}</option>)}
      </select></label>
      <button className="button" onClick={() => void copy()}><Copy aria-hidden="true" />{isTask ? '复制当前模板' : '复制本节'}</button>
    </div>
    <p className="guide-reading" tabIndex={0}>{body}</p>
    {notice && <p role="status" className="review-notice">{notice}</p>}
    <details><summary>{isTask ? '使用模板前请核对目标和授权' : '关于本指南与随包文件'}</summary>
      <p>{intro.trim().split('\n').slice(1).join(' ').trim()}</p>
    </details>
  </section>
}
