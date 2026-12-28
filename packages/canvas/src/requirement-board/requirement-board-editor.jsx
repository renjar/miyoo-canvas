import React, { useState } from 'react';
import { Button, SegmentedControl, SegmentedControlItem, TextArea, TextInput } from '../ui/controls';
import { Glyph } from '../ui/icons';
import {
  SCOPE_STATUS_LABELS,
  STAGE_LABELS,
  buildBoardSavePayload,
  draftFromBoard,
} from './requirement-board-model.mjs';

const STAGE_KEYS = Object.keys(STAGE_LABELS);
const SCOPE_STATUS_KEYS = Object.keys(SCOPE_STATUS_LABELS);

/**
 * 需求看板轻量就地编辑器：仅维护标题、迭代、阶段、一句话摘要、背景及简单范围项，不做重型富文本。
 */
export function RequirementBoardEditor({
  board = null,
  fallbackTitle = '',
  saving = false,
  onSave,
  onCancel,
}) {
  const [draft, setDraft] = useState(() => draftFromBoard(board, fallbackTitle));
  const [formError, setFormError] = useState('');

  const updateField = (key, value) => {
    setDraft(prev => ({ ...prev, [key]: value }));
    if (formError) setFormError('');
  };

  const updateScopeItem = (index, patch) => {
    setDraft(prev => ({
      ...prev,
      scopeItems: prev.scopeItems.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    }));
  };

  const addScopeItem = () => {
    setDraft(prev => ({
      ...prev,
      scopeItems: [
        ...prev.scopeItems,
        { id: `scope-${Date.now()}-${prev.scopeItems.length + 1}`, title: '', summary: '', status: 'planned' },
      ],
    }));
  };

  const removeScopeItem = index => {
    setDraft(prev => ({
      ...prev,
      scopeItems: prev.scopeItems.filter((_, idx) => idx !== index),
    }));
  };

  const handleSubmit = async event => {
    event?.preventDefault?.();
    if (!String(draft.title ?? '').trim()) {
      setFormError('请填写需求标题');
      return;
    }
    const payload = buildBoardSavePayload(draft, board);
    const res = await onSave?.(payload);
    if (res && !res.ok) {
      setFormError(res.message || '保存失败');
    }
  };

  return (
    <form className="req-board-editor" data-testid="req-board-editor" onSubmit={handleSubmit}>
      <div className="req-board-editor-row">
        <TextInput
          label="标题"
          isRequired
          size="sm"
          value={draft.title}
          placeholder="例如：订单详情页重构"
          onChange={value => updateField('title', value)}
        />
        <TextInput
          label="迭代"
          size="sm"
          value={draft.iteration}
          placeholder="例如：v0.18 / 2026-W52"
          onChange={value => updateField('iteration', value)}
        />
      </div>

      <div className="req-board-section">
        <span className="req-board-section-title">阶段</span>
        <SegmentedControl
          size="sm"
          value={draft.stage}
          onChange={value => updateField('stage', value)}
          aria-label="选择需求阶段"
        >
          {STAGE_KEYS.map(key => (
            <SegmentedControlItem key={key} value={key} label={STAGE_LABELS[key].label} />
          ))}
        </SegmentedControl>
      </div>

      <TextInput
        label="一句话摘要"
        size="sm"
        value={draft.summary}
        placeholder="用一句话说清本次需求要达成什么"
        onChange={value => updateField('summary', value)}
      />

      <TextArea
        label="背景与问题"
        rows={3}
        value={draft.background}
        placeholder="记录背景、核心痛点或业务约束"
        onChange={value => updateField('background', value)}
      />

      <div className="req-board-section">
        <div className="req-board-item-head">
          <span className="req-board-section-title">核心范围</span>
          <Button
            size="sm"
            variant="ghost"
            label="添加范围项"
            icon={<Glyph name="Plus" size={14} />}
            onClick={addScopeItem}
          />
        </div>
        {draft.scopeItems.map((item, idx) => (
          <div key={item.id ?? idx} className="req-board-editor-scope-item">
            <div className="req-board-editor-row">
              <TextInput
                label={`范围 ${idx + 1}`}
                isLabelHidden
                size="sm"
                value={item.title}
                placeholder="范围项标题"
                onChange={value => updateScopeItem(idx, { title: value })}
              />
              <Button
                size="sm"
                variant="ghost"
                label="移除"
                icon={<Glyph name="Trash2" size={14} />}
                onClick={() => removeScopeItem(idx)}
              />
            </div>
            <TextInput
              label={`范围说明 ${idx + 1}`}
              isLabelHidden
              size="sm"
              value={item.summary}
              placeholder="简短说明（可选）"
              onChange={value => updateScopeItem(idx, { summary: value })}
            />
            <SegmentedControl
              size="sm"
              value={item.status || 'planned'}
              onChange={value => updateScopeItem(idx, { status: value })}
              aria-label={`范围 ${idx + 1} 状态`}
            >
              {SCOPE_STATUS_KEYS.map(key => (
                <SegmentedControlItem key={key} value={key} label={SCOPE_STATUS_LABELS[key].label} />
              ))}
            </SegmentedControl>
          </div>
        ))}
      </div>

      {formError && (
        <span className="req-board-tone-chip" data-tone="danger" role="alert">{formError}</span>
      )}

      <div className="req-board-editor-actions">
        <Button size="sm" variant="ghost" label="取消" isDisabled={saving} onClick={onCancel} />
        <Button
          size="sm"
          variant="primary"
          type="submit"
          label={saving ? '保存中…' : '保存'}
          isDisabled={saving}
        />
      </div>
    </form>
  );
}
