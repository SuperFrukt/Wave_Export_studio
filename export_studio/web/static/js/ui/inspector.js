/**
 * Export Studio — Инспектор свойств (правая панель Sidebar)
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state } = ES;
  const { formatSi, formatFreq, findTrace, getTraceYAtX } = ES.utils;

  const GS = () => ES.groupSelection;
  const commonValue = (items, getter, eqFn) => GS().commonValue(items, getter, eqFn);
  const commonBool = (items, getter) => GS().commonBool(items, getter);
  const commonArrayMembership = (items, arrayGetter, key) => GS().commonArrayMembership(items, arrayGetter, key);

  function onObjectSelected(e) {
    if (state._suppressInspectorUpdate) return;
    if (e.target) {
      e.target._prevLeft = e.target.left;
      e.target._prevTop = e.target.top;
    }
    const active = state.canvas.getActiveObject();
    if (active && active.type === 'activeSelection') {
      state.selectedObject = active;
      updateInspectorFromSelectedObject(active);
      ES.commands?.refreshStates?.();
      return;
    }
    const selected = e.selected ? e.selected[0] : active;
    if (selected?.isPlotCursor) {
      const plotObj = state.canvas.getObjects().find(o => o.widgetId === selected.targetPlotId);
      if (plotObj) {
        state.selectedObject = plotObj;
        updateInspectorFromSelectedObject(plotObj);
      }
      ES.commands?.refreshStates?.();
      return;
    }
    state.selectedObject = selected;
    updateInspectorFromSelectedObject(selected);
    ES.commands?.refreshStates?.();
  }

  function onSelectionCleared() {
    if (state._suppressInspectorUpdate) return;
    if (state.canvas?.getActiveObject?.()) return;
    state.selectedObject = null;
    const lockBtn = document.getElementById('btnLockWidget');
    if (lockBtn) {
      lockBtn.textContent = '🔓';
      lockBtn.classList.remove('active');
    }
    showCanvasPropsPanel();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
  }

  function showCanvasPropsPanel() {
    document.getElementById('canvasPropsPanel').classList.add('active');
    document.getElementById('widgetPropsPanel').classList.remove('active');
    document.getElementById('sidebarTitle').textContent = 'Свойства холста';
  }

  const SNAPSHOT_SUPPORTED_TYPES = new Set(['plot', 'metrics_table', 'text', 'cursor_info']);

  function updateWidgetSnapshotSelect(members) {
    const row = document.getElementById('widgetSnapshotRow');
    const sel = document.getElementById('propWidgetSnapshot');
    if (!row || !sel) return;

    const allSupport = members.length > 0 && members.every((m) => SNAPSHOT_SUPPORTED_TYPES.has(m.widgetType));
    if (!allSupport) {
      row.style.display = 'none';
      return;
    }

    row.style.display = '';
    sel.innerHTML = '';

    const defName = state.snapshots?.[state.activeSnapshotId]?.name || 'Основной';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = `По умолчанию (${defName})`;
    sel.appendChild(defOpt);

    for (const [sid, entry] of Object.entries(state.snapshots || {})) {
      const opt = document.createElement('option');
      opt.value = sid;
      opt.textContent = entry.name || sid;
      sel.appendChild(opt);
    }

    const commonSid = commonValue(members, (m) => m.widgetConfig?.binding?.snapshot_id || '');
    GS().setSelectValueWithMixed(sel, commonSid);
  }

  function updateWidgetBorderBgPropsUI(members) {
    const gs = GS();
    const pal = ES.getPalette ? ES.getPalette(state.currentTheme) : {};
    const resolveCS = (m) => (
      ES.widgets?.resolveCardStyle
        ? ES.widgets.resolveCardStyle(m.widgetConfig, pal)
        : {
            bgEnabled: m.widgetType !== 'text',
            borderEnabled: m.widgetType !== 'text',
            bgOpacity: m.widgetType !== 'text' ? 1 : 0,
            bgColor: pal.bg_card || '#1A1A1E',
            borderColor: pal.border_card || '#2E2E36',
            borderWidth: m.widgetType !== 'text' ? 1 : 0,
            borderStyle: 'solid',
          }
    );

    const bgChk = document.getElementById('propWidgetBgEnabled');
    if (bgChk) {
      gs.setCheckboxWithMixed(bgChk, commonBool(members, (m) => resolveCS(m).bgEnabled));
    }
    const bgColorEl = document.getElementById('propWidgetBgColor');
    if (bgColorEl) {
      gs.setColorInputWithMixed(bgColorEl, commonValue(members, (m) => resolveCS(m).bgColor));
    }
    const bgOpacityEl = document.getElementById('propWidgetBgOpacity');
    const bgOpacityValEl = document.getElementById('propWidgetBgOpacityVal');
    if (bgOpacityEl) {
      const commonOp = commonValue(members, (m) => Math.round(resolveCS(m).bgOpacity * 100));
      if (commonOp === gs.MIXED_VALUE) {
        bgOpacityEl.value = 100;
        if (bgOpacityValEl) bgOpacityValEl.textContent = '*';
      } else {
        bgOpacityEl.value = commonOp;
        if (bgOpacityValEl) bgOpacityValEl.textContent = `${commonOp}%`;
      }
    }

    const borderChk = document.getElementById('propWidgetBorderEnabled');
    if (borderChk) {
      gs.setCheckboxWithMixed(borderChk, commonBool(members, (m) => resolveCS(m).borderEnabled));
    }
    const borderColorEl = document.getElementById('propWidgetBorderColor');
    if (borderColorEl) {
      gs.setColorInputWithMixed(borderColorEl, commonValue(members, (m) => resolveCS(m).borderColor));
    }
    const borderWidthEl = document.getElementById('propWidgetBorderWidth');
    if (borderWidthEl) {
      borderWidthEl.value = commonValue(members, (m) => resolveCS(m).borderWidth);
    }
    const borderStyleEl = document.getElementById('propWidgetBorderStyle');
    if (borderStyleEl) {
      gs.setSelectValueWithMixed(borderStyleEl, commonValue(members, (m) => resolveCS(m).borderStyle));
    }
  }

  function updateInspectorFromSelectedObject(obj) {
    const groupSec = document.getElementById('groupBoundsSection');
    const gs = GS();

    if (obj && obj.type === 'activeSelection') {
      const members = obj.getObjects().filter((o) => o.widgetId);
      if (members.length === 0) {
        showCanvasPropsPanel();
        return;
      }

      const summary = gs.getSelectionSummary(members);
      state.isUpdatingUI = true;
      document.getElementById('canvasPropsPanel').classList.remove('active');
      document.getElementById('widgetPropsPanel').classList.add('active');
      document.getElementById('sidebarTitle').textContent = obj.logicalGroupId
        ? `Группа (${members.length} эл.)`
        : `Выделено: ${members.length} эл.`;

      if (groupSec) {
        groupSec.style.display = 'block';
        document.getElementById('propGroupX').value = Math.round(obj.left);
        document.getElementById('propGroupY').value = Math.round(obj.top);
        document.getElementById('propGroupW').value = Math.round(obj.width * (obj.scaleX || 1));
        document.getElementById('propGroupH').value = Math.round(obj.height * (obj.scaleY || 1));
      }

      document.getElementById('propWidgetId').value = summary.isSingleType
        ? `Множество ${summary.commonType.toUpperCase()} (${members.length})`
        : `Множество (${members.length})`;
      document.getElementById('propWidgetTitle').value = commonValue(members, (m) => m.widgetConfig?.title || '');
      updateWidgetSnapshotSelect(members);

      const getBounds = (m) => ES.interactions?.getObjectCanvasBounds?.(m) || {
        left: m.left,
        top: m.top,
        width: m.width * (m.scaleX || 1),
        height: m.height * (m.scaleY || 1),
      };

      document.getElementById('propWidgetX').value = commonValue(members, (m) => Math.round(getBounds(m).left));
      document.getElementById('propWidgetY').value = commonValue(members, (m) => Math.round(getBounds(m).top));
      document.getElementById('propWidgetW').value = commonValue(members, (m) => Math.round(getBounds(m).width));
      document.getElementById('propWidgetH').value = commonValue(members, (m) => Math.round(getBounds(m).height));

      const lockedState = commonBool(members, (m) => Boolean(m.widgetConfig?.locked));
      const lockChk = document.getElementById('propWidgetLocked');
        gs.setCheckboxWithMixed(lockChk, lockedState);

        const lockBtn = document.getElementById('btnLockWidget');
        if (lockBtn) {
          const allLocked = lockedState.value && !lockedState.mixed;
          lockBtn.textContent = allLocked ? '🔒' : '🔓';
          lockBtn.classList.toggle('active', allLocked);
        }

          document.querySelectorAll('.widget-subprops').forEach((p) => { p.style.display = 'none'; });
          updateWidgetBorderBgPropsUI(members);

          if (summary.isSingleType) {
            populateTypeSpecificInspector(summary.commonType, members);
          } else {
            updateSharedStylePropsUI(members, summary.sharedCapabilities);
          }

          state.isUpdatingUI = false;
          return;
        }

        if (!obj || !obj.widgetId) {
          showCanvasPropsPanel();
          return;
        }

        if (groupSec) groupSec.style.display = 'none';

        state.isUpdatingUI = true;
        document.getElementById('canvasPropsPanel').classList.remove('active');
        document.getElementById('widgetPropsPanel').classList.add('active');
        document.getElementById('sidebarTitle').textContent = `Виджет: ${obj.widgetType.toUpperCase()}`;

        const cfg = obj.widgetConfig || {};
        document.getElementById('propWidgetId').value = obj.widgetId;
        document.getElementById('propWidgetTitle').value = cfg.title || '';
    updateWidgetSnapshotSelect([obj]);

        document.getElementById('propWidgetX').value = Math.round(obj.left);
        document.getElementById('propWidgetY').value = Math.round(obj.top);
        document.getElementById('propWidgetW').value = Math.round(obj.width * (obj.scaleX || 1));
        document.getElementById('propWidgetH').value = Math.round(obj.height * (obj.scaleY || 1));

        const isLocked = !!cfg.locked;
        const lockChk = document.getElementById('propWidgetLocked');
        if (lockChk) {
          lockChk.checked = isLocked;
          lockChk.indeterminate = false;
        }
        const lockBtn = document.getElementById('btnLockWidget');
        if (lockBtn) {
          lockBtn.textContent = isLocked ? '🔒' : '🔓';
          lockBtn.classList.toggle('active', isLocked);
        }

        document.querySelectorAll('.widget-subprops').forEach(p => { p.style.display = 'none'; });
        updateWidgetBorderBgPropsUI([obj]);
        populateTypeSpecificInspector(obj.widgetType, [obj]);

          state.isUpdatingUI = false;
        }

        function updateSharedStylePropsUI(members, caps) {
          const sec = document.getElementById('groupSharedStyleProps');
          if (!sec || !caps || caps.length === 0) return;
          const gs = GS();
          sec.style.display = 'block';

          const fontSizeRow = document.getElementById('sharedPropFontSizeRow');
          if (fontSizeRow) {
            const has = caps.includes('font_size');
            fontSizeRow.style.display = has ? '' : 'none';
            if (has) {
              document.getElementById('propSharedFontSize').value = commonValue(members, gs.getSharedFontSize);
            }
          }

          const titleFontSizeRow = document.getElementById('sharedPropTitleFontSizeRow');
          if (titleFontSizeRow) {
            const has = caps.includes('title_font_size');
            titleFontSizeRow.style.display = has ? '' : 'none';
            if (has) {
              document.getElementById('propSharedTitleFontSize').value = commonValue(members, gs.getSharedTitleFontSize);
            }
          }

          const fontFamilyRow = document.getElementById('sharedPropFontFamilyRow');
          if (fontFamilyRow) {
            const has = caps.includes('font_family');
            fontFamilyRow.style.display = has ? '' : 'none';
            if (has) {
              gs.setSelectValueWithMixed(
                document.getElementById('propSharedFontFamily'),
                commonValue(members, gs.getSharedFontFamily)
              );
            }
          }

          const colorRow = document.getElementById('sharedPropColorRow');
          if (colorRow) {
            const has = caps.includes('color');
            colorRow.style.display = has ? '' : 'none';
            if (has) {
              gs.setColorInputWithMixed(
                document.getElementById('propSharedColor'),
                commonValue(members, gs.getSharedColor)
              );
            }
          }
        }

        function populateTypeSpecificInspector(widgetType, members) {
          const gs = GS();
          if (widgetType === 'text') {
            document.getElementById('textSpecificProps').style.display = 'block';
            document.getElementById('propTextContent').value = commonValue(
              members,
              (m) => m.widgetConfig?.binding?.template_string ?? m.widgetConfig?.style?.text ?? m.text ?? ''
            );
            document.getElementById('propTextFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || m.fontSize || 18
            );
            gs.setColorInputWithMixed(
              document.getElementById('propTextColor'),
              commonValue(members, (m) => m.widgetConfig?.style?.text_color || m.fill || '#FFFFFF')
            );
            gs.setSelectValueWithMixed(
              document.getElementById('propTextFontFamily'),
              commonValue(members, (m) => m.widgetConfig?.style?.font_family || m.fontFamily || 'Segoe UI')
            );

            const boldState = commonBool(members, (m) => m.widgetConfig?.style?.font_weight === 'bold' || m.fontWeight === 'bold');
            const italicState = commonBool(members, (m) => m.widgetConfig?.style?.font_style === 'italic' || m.fontStyle === 'italic');
            gs.setToggleButtonWithMixed(document.getElementById('btnTextBold'), boldState);
            gs.setToggleButtonWithMixed(document.getElementById('btnTextItalic'), italicState);

            const align = commonValue(members, (m) => m.widgetConfig?.style?.alignment || m.textAlign || 'left');
            document.querySelectorAll('#textFormattingGroup .btn-text-align').forEach(btn => {
              btn.classList.toggle('active', align !== gs.MIXED_VALUE && btn.getAttribute('data-align') === align);
            });
            updatePlaceholderSelectOptions(members);
          } else if (widgetType === 'math') {
            document.getElementById('mathSpecificProps').style.display = 'block';
            const formula = commonValue(members, (m) => m.widgetConfig?.style?.formula || '');
            document.getElementById('propMathFormula').value = formula;
            document.getElementById('propMathFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || 24
            );
            gs.setColorInputWithMixed(
              document.getElementById('propMathColor'),
              commonValue(members, (m) => m.widgetConfig?.style?.color || '#00E5FF')
            );
            updateMathPreview(formula);
          } else if (widgetType === 'plot') {
            document.getElementById('plotSpecificProps').style.display = 'block';
            const pal = ES.getPalette ? ES.getPalette(state.currentTheme) : {};
            const defaultPlotBg = pal.plot_bg || '#0A0A0C';
            gs.setColorInputWithMixed(
              document.getElementById('propPlotBgColor'),
              commonValue(members, (m) => m.widgetConfig?.style?.plot_bg || defaultPlotBg)
            );
            document.getElementById('propPlotAxisFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.axis_font_size || 14
            );
            document.getElementById('propPlotTitleFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.title_font_size || 18
            );
            gs.setSelectValueWithMixed(
              document.getElementById('propPlotFontFamily'),
              commonValue(members, (m) => m.widgetConfig?.style?.font_family || 'Segoe UI')
            );
            gs.setCheckboxWithMixed(
              document.getElementById('propPlotAxisBold'),
              commonBool(members, (m) => m.widgetConfig?.style?.axis_bold !== false)
            );
            const titleAlign = commonValue(members, (m) => m.widgetConfig?.style?.title_align || 'center');
            document.querySelectorAll('#plotTitleAlignGroup .btn-seg').forEach(btn => {
              btn.classList.toggle('active', titleAlign !== gs.MIXED_VALUE && btn.getAttribute('data-align') === titleAlign);
            });
            gs.setCheckboxWithMixed(
              document.getElementById('propPlotShowCursorLabels'),
              commonBool(members, (m) => Boolean(m.widgetConfig?.binding?.show_cursor_labels))
            );
            document.getElementById('propPlotCursorFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.binding?.cursor_font_size ?? 9
            );
            document.getElementById('propPlotCursorLabelY').value = commonValue(
              members,
              (m) => m.widgetConfig?.binding?.cursor_label_y ?? 0.96
            );
            updatePlotTracesUI(members);
            updatePlotCursorsUI(members);
            updatePlotLimitsUI(members);
          } else if (widgetType === 'metrics_table') {
            document.getElementById('metricsTableSpecificProps').style.display = 'block';
            document.getElementById('propMetricsFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || 14
            );
            document.getElementById('propMetricsTitleFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.title_font_size || 15
            );
            updateMetricsTableUI(members);
          } else if (widgetType === 'cursor_info') {
            document.getElementById('cursorInfoSpecificProps').style.display = 'block';
            document.getElementById('propCursorInfoFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.font_size || 16
            );
            document.getElementById('propCursorInfoTitleFontSize').value = commonValue(
              members,
              (m) => m.widgetConfig?.style?.title_font_size || 15
            );
            gs.setSelectValueWithMixed(
              document.getElementById('propCursorInfoFontFamily'),
              commonValue(members, (m) => m.widgetConfig?.style?.font_family || 'Consolas')
            );
            updateCursorInfoTargetSelect(members);
          }
        }

        function updatePlaceholderSelectOptions(members) {
          const sel = document.getElementById('selectPlaceholder');
          if (!sel) return;
          const cfg = members && members[0] ? members[0].widgetConfig : null;
          const snap = ES.getWidgetSnapshot ? ES.getWidgetSnapshot(cfg) : state.snapshot;
          const vars = snap?.variables || {};
          sel.innerHTML = '<option value="">-- Выберите переменную --</option>';
          for (const [k, v] of Object.entries(vars)) {
            const opt = document.createElement('option');
            opt.value = `{${k}}`;
            const preview = String(v).length > 26 ? `${String(v).slice(0, 26)}…` : String(v);
            opt.textContent = `{${k}} — ${preview}`;
            sel.appendChild(opt);
          }
        }

          function normalizeMembers(cfgOrMembers) {
            if (Array.isArray(cfgOrMembers)) return cfgOrMembers;
            if (cfgOrMembers && cfgOrMembers.widgetId) return [cfgOrMembers];
            if (cfgOrMembers && cfgOrMembers.widget_id) {
              const obj = state.canvas?.getObjects?.().find((o) => o.widgetId === cfgOrMembers.widget_id);
              return obj ? [obj] : [{ widgetId: cfgOrMembers.widget_id, widgetType: cfgOrMembers.widget_type, widgetConfig: cfgOrMembers }];
            }
            return [];
          }

          function updateMetricsTableUI(cfgOrMembers) {
            const listEl = document.getElementById('metricsTableFieldsList');
            if (!listEl) return;
            listEl.innerHTML = '';

            const members = normalizeMembers(cfgOrMembers);
            if (members.length === 0) return;

            const primarySnap = ES.getWidgetSnapshot
              ? ES.getWidgetSnapshot(members[0].widgetConfig)
              : state.snapshot;
            const metrics = primarySnap?.metrics || {};
            const vars = primarySnap?.variables || {};
            const defaultMetricKeys = Object.keys(metrics);
            members.forEach((m) => {
              m.widgetConfig = m.widgetConfig || {};
              m.widgetConfig.binding = m.widgetConfig.binding || {};
              if (!Array.isArray(m.widgetConfig.binding.fields)) {
                m.widgetConfig.binding.fields = defaultMetricKeys.slice();
              }
            });

            const filterText = (document.getElementById('metricsFilterInput')?.value || '').trim().toLowerCase();
            const varLabelsRu = ES.widgets.VARIABLE_LABELS_RU || {};

            const appendGroup = (groupTitle, entries) => {
              const filtered = entries.filter(([key, label, val]) => {
                if (!filterText) return true;
                return (
                  key.toLowerCase().includes(filterText) ||
                  label.toLowerCase().includes(filterText) ||
                  String(val).toLowerCase().includes(filterText)
                );
              });
              if (filtered.length === 0) return;

              const hdr = document.createElement('div');
              hdr.className = 'metrics-field-group-title';
              hdr.textContent = groupTitle;
              listEl.appendChild(hdr);

              for (const [key, label, val] of filtered) {
                const row = document.createElement('label');
                row.className = 'metrics-field-item';
                const chkState = commonArrayMembership(members, (m) => m.widgetConfig?.binding?.fields || [], key);

                row.innerHTML = `
          <span class="metrics-field-left">
            <input type="checkbox" value="${key}">
            <span class="metrics-field-name" title="${key}">${label}</span>
          </span>
          <span class="metrics-field-val" title="${String(val)}">${String(val)}</span>
        `;

                  const chk = row.querySelector('input[type="checkbox"]');
                  GS().setCheckboxWithMixed(chk, chkState);

                  chk.addEventListener('change', (e) => {
                    const checked = e.target.checked;
                    GS().applyToActive((m) => {
                      m.widgetConfig.binding = m.widgetConfig.binding || {};
                      if (!Array.isArray(m.widgetConfig.binding.fields)) {
                        m.widgetConfig.binding.fields = defaultMetricKeys.slice();
                      }
                      const idx = m.widgetConfig.binding.fields.indexOf(key);
                      if (checked) {
                        if (idx < 0) m.widgetConfig.binding.fields.push(key);
                      } else {
                        if (idx >= 0) m.widgetConfig.binding.fields.splice(idx, 1);
                      }
                      return 'rebuild';
                    }, { expectedType: 'metrics_table', rebuild: true });
                  });

                  listEl.appendChild(row);
                }
    };

              const metricEntries = Object.entries(metrics).map(([k, m]) => [
                k,
                m.channel_or_source ? `${m.title} (${m.channel_or_source})` : m.title,
                m.formatted_value,
              ]);
              const varEntries = Object.entries(vars).map(([k, v]) => [
                k,
                varLabelsRu[k] ? `${varLabelsRu[k]} (${k})` : k,
                v,
              ]);

              appendGroup('Результаты измерений (Метрики)', metricEntries);
              appendGroup('Метаданные и переменные', varEntries);

              if (listEl.children.length === 0) {
                listEl.innerHTML = '<div style="font-size:12px;color:#94A3B8;padding:8px;">Ничего не найдено</div>';
              }
            }

            function updateMathPreview(formula) {
              const box = document.getElementById('mathPreviewBox');
              if (formula === GS().MIXED_VALUE) {
                box.innerHTML = '<span style="color:#94A3B8;font-size:12px;">Разные формулы (*)</span>';
                return;
              }
              try {
                box.innerHTML = katex.renderToString(formula || 'E = mc^2', { displayMode: true, throwOnError: false });
              } catch (e) {
                box.innerHTML = `<span style="color:red">${e.message}</span>`;
              }
            }

              function updatePlotTracesUI(cfgOrMembers) {
                const listEl = document.getElementById('plotTracesCheckboxes');
                listEl.innerHTML = '';
                const members = normalizeMembers(cfgOrMembers);
                if (members.length === 0) return;

                // Собираем уникальные добавленные кривые по всем выделенным графикам
                const addedKeys = [];
                members.forEach((m) => {
                  (m.widgetConfig?.binding?.trace_ids || []).forEach((k) => {
                    if (!addedKeys.includes(k)) addedKeys.push(k);
                  });
                });

                if (addedKeys.length === 0) {
                  listEl.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:6px 4px;">Нет добавленных кривых. Нажмите «+ Добавить».</div>';
                  return;
                }

                addedKeys.forEach((traceKey) => {
                  const primarySnapId = members[0].widgetConfig?.binding?.snapshot_id || state.activeSnapshotId;
                  const resolved = ES.resolveTraceRef
                    ? ES.resolveTraceRef(traceKey, primarySnapId)
                    : { trace: state.snapshot?.traces?.[traceKey], isExternal: false, snapshotName: '' };
                  const trace = resolved?.trace;
                  if (!trace) return;

                  const isHidden = members.every((m) => (m.widgetConfig?.binding?.hidden_trace_ids || []).includes(traceKey));
                  const customStyle = members[0].widgetConfig?.binding?.trace_styles?.[traceKey] || {};
                  const curColor = customStyle.color || trace.color || '#00E5FF';
                  const curLineStyle = customStyle.line_style || trace.line_style || 'solid';
                  const displayName = trace.name || resolved.traceId || traceKey;
                  const tooltip = resolved.isExternal && resolved.snapshotName
                    ? `${displayName} [${resolved.snapshotName}]`
                    : displayName;

                  const row = document.createElement('div');
                  row.className = `trace-added-row${isHidden ? ' is-hidden-trace' : ''}`;

                  const visBtn = document.createElement('button');
                  visBtn.type = 'button';
                  visBtn.className = `snap-icon-btn${isHidden ? '' : ' active'}`;
                  visBtn.textContent = isHidden ? '🚫' : '👁';
                  visBtn.title = isHidden ? 'Показать кривую на графике' : 'Временно скрыть кривую';
                  visBtn.addEventListener('click', () => {
                    GS().applyToActive((m) => {
                      m.widgetConfig.binding = m.widgetConfig.binding || {};
                      const hidden = m.widgetConfig.binding.hidden_trace_ids || [];
                      const idx = hidden.indexOf(traceKey);
                      if (isHidden) {
                        if (idx >= 0) hidden.splice(idx, 1);
                      } else {
                        if (idx < 0) hidden.push(traceKey);
                      }
                      m.widgetConfig.binding.hidden_trace_ids = hidden;
                      return 'rebuild';
                    }, { expectedType: 'plot', rebuild: true, updateInspector: true });
                  });

                  const colorIn = document.createElement('input');
                  colorIn.type = 'color';
                  colorIn.className = 'trace-color-input';
                  colorIn.value = curColor;
                  colorIn.title = 'Цвет кривой';
                  colorIn.addEventListener('input', (e) => {
                    const col = e.target.value;
                    GS().applyToActive((m) => {
                      m.widgetConfig.binding = m.widgetConfig.binding || {};
                      m.widgetConfig.binding.trace_styles = m.widgetConfig.binding.trace_styles || {};
                      m.widgetConfig.binding.trace_styles[traceKey] = {
                        ...(m.widgetConfig.binding.trace_styles[traceKey] || {}),
                        color: col,
                      };
                      return 'rebuild';
                    }, { expectedType: 'plot', rebuild: true, skipInspector: true });
                  });

                  const styleSel = document.createElement('select');
                  styleSel.className = 'trace-style-select';
                  styleSel.title = 'Тип линии';
                  [
                    ['solid', '───'],
                    ['dashed', '- - -'],
                    ['dotted', '····'],
                    ['dashdot', '-·-·'],
                  ].forEach(([val, lbl]) => {
                    const opt = document.createElement('option');
                    opt.value = val;
                    opt.textContent = lbl;
                    if (val === curLineStyle || (val === 'solid' && curLineStyle === '-') || (val === 'dashed' && curLineStyle === '--') || (val === 'dotted' && curLineStyle === ':') || (val === 'dashdot' && curLineStyle === '-.')) {
                      opt.selected = true;
                    }
                    styleSel.appendChild(opt);
                  });
                  styleSel.addEventListener('change', (e) => {
                    const ls = e.target.value;
                    GS().applyToActive((m) => {
                      m.widgetConfig.binding = m.widgetConfig.binding || {};
                      m.widgetConfig.binding.trace_styles = m.widgetConfig.binding.trace_styles || {};
                      m.widgetConfig.binding.trace_styles[traceKey] = {
                        ...(m.widgetConfig.binding.trace_styles[traceKey] || {}),
                        line_style: ls,
                      };
                      return 'rebuild';
                    }, { expectedType: 'plot', rebuild: true });
                  });

                  const nameIn = document.createElement('input');
                  nameIn.type = 'text';
                  nameIn.className = 'trace-name-input';
                  nameIn.value = displayName;
                  nameIn.title = tooltip;
                  nameIn.addEventListener('input', (e) => {
                    trace.name = e.target.value;
                    GS().applyToActive(() => 'rebuild', { expectedType: 'plot', rebuild: true, saveUndo: false, skipInspector: true });
                  });

                  const delBtn = document.createElement('button');
                  delBtn.type = 'button';
                  delBtn.className = 'snap-icon-btn danger';
                  delBtn.textContent = '✕';
                  delBtn.title = 'Удалить кривую с графика';
                  delBtn.addEventListener('click', () => {
                    GS().applyToActive((m) => {
                      m.widgetConfig.binding = m.widgetConfig.binding || {};
                      m.widgetConfig.binding.trace_ids = (m.widgetConfig.binding.trace_ids || []).filter((k) => k !== traceKey);
                      if (Array.isArray(m.widgetConfig.binding.hidden_trace_ids)) {
                        m.widgetConfig.binding.hidden_trace_ids = m.widgetConfig.binding.hidden_trace_ids.filter((k) => k !== traceKey);
                      }
                      return 'rebuild';
                    }, { expectedType: 'plot', rebuild: true, updateInspector: true });
                  });

                  row.appendChild(visBtn);
                  row.appendChild(colorIn);
                  row.appendChild(styleSel);
                  row.appendChild(nameIn);
                  row.appendChild(delBtn);
                  listEl.appendChild(row);
                });
              }

              let _tracePickerSelected = null;

              function addSelectedTraceToActivePlots(selInfo) {
                if (!selInfo) return;
                const { snapshotId, traceId } = selInfo;
                GS().applyToActive((m) => {
                  m.widgetConfig.binding = m.widgetConfig.binding || {};
                  const plotSnapId = m.widgetConfig.binding.snapshot_id || state.activeSnapshotId;
                  const traceKey = (snapshotId === plotSnapId) ? traceId : `${snapshotId}:${traceId}`;
                  const arr = m.widgetConfig.binding.trace_ids || [];
                  if (!arr.includes(traceKey)) arr.push(traceKey);
                  m.widgetConfig.binding.trace_ids = arr;
                  if (Array.isArray(m.widgetConfig.binding.hidden_trace_ids)) {
                    m.widgetConfig.binding.hidden_trace_ids = m.widgetConfig.binding.hidden_trace_ids.filter((k) => k !== traceKey);
                  }
                  return 'rebuild';
                }, { expectedType: 'plot', rebuild: true, updateInspector: true });
                ES.showStatus?.(`Кривая добавлена на график: ${traceId}`);
              }

              function closeTracePickerModal() {
                const modal = document.getElementById('tracePickerModal');
                if (modal) modal.style.display = 'none';
                _tracePickerSelected = null;
              }

              function openTracePickerModal() {
                const modal = document.getElementById('tracePickerModal');
                const treeEl = document.getElementById('tracePickerTree');
                const addBtn = document.getElementById('btnTracePickerAdd');
                if (!modal || !treeEl || !addBtn) return;

                _tracePickerSelected = null;
                addBtn.disabled = true;
                treeEl.innerHTML = '';

                const snapshotsMap = state.snapshots || {};
                const sids = Object.keys(snapshotsMap);
                if (sids.length === 0 && state.snapshot) {
                  snapshotsMap.snap_1 = { snapshot_id: 'snap_1', name: 'Основной снимок', data: state.snapshot };
                  sids.push('snap_1');
                }

                sids.forEach((sid, idx) => {
                  const entry = snapshotsMap[sid];
                  const traces = Object.entries(entry?.data?.traces || {});
                  const grp = document.createElement('div');
                  grp.className = `tp-snap-group${idx > 0 && sid !== state.activeSnapshotId ? ' collapsed' : ''}`;

                  const hdr = document.createElement('div');
                  hdr.className = 'tp-snap-header';
                  const arrow = document.createElement('span');
                  arrow.textContent = grp.classList.contains('collapsed') ? '▸' : '▾';
                  const title = document.createElement('span');
                  title.textContent = `${sid === state.activeSnapshotId ? '★ ' : ''}${entry.name || sid}`;
                  const cnt = document.createElement('span');
                  cnt.className = 'snap-mgr-count';
                  cnt.style.marginLeft = 'auto';
                  cnt.textContent = `${traces.length}`;

                  hdr.appendChild(arrow);
                  hdr.appendChild(title);
                  hdr.appendChild(cnt);
                  hdr.addEventListener('click', () => {
                    const collapsed = grp.classList.toggle('collapsed');
                    arrow.textContent = collapsed ? '▸' : '▾';
                  });

                  const children = document.createElement('div');
                  children.className = 'tp-snap-children';

                  if (traces.length === 0) {
                    const empty = document.createElement('div');
                    empty.style.cssText = 'font-size:11px;color:#64748B;padding:6px 8px;';
                    empty.textContent = 'Нет сигналов в этом снимке';
                    children.appendChild(empty);
                  } else {
                    traces.forEach(([tid, tr]) => {
                      const item = document.createElement('div');
                      item.className = 'tp-trace-item';
                      item.innerHTML = `
                        <span class="color-dot" style="background:${tr.color || '#00E5FF'};flex-shrink:0;"></span>
                        <span>${tr.name || tid}</span>
                        <span class="tp-trace-meta">${Number(tr.points_count ?? (tr.x_data || []).length).toLocaleString('ru-RU')} pts · ${tr.y_unit || 'В'}</span>
                      `;
                      item.addEventListener('click', () => {
                        treeEl.querySelectorAll('.tp-trace-item.selected').forEach((el) => el.classList.remove('selected'));
                        item.classList.add('selected');
                        _tracePickerSelected = { snapshotId: sid, traceId: tid };
                        addBtn.disabled = false;
                      });
                      item.addEventListener('dblclick', () => {
                        addSelectedTraceToActivePlots({ snapshotId: sid, traceId: tid });
                      });
                      children.appendChild(item);
                    });
                  }

                  grp.appendChild(hdr);
                  grp.appendChild(children);
                  treeEl.appendChild(grp);
                });

                addBtn.onclick = () => addSelectedTraceToActivePlots(_tracePickerSelected);
                modal.style.display = 'flex';
              }

                  function getAddedPlotTraceSources(plotCfg) {
                    const traceIds = plotCfg?.binding?.trace_ids || [];
                    const plotSnapId = plotCfg?.binding?.snapshot_id;
                    const sources = [];
                    traceIds.forEach((traceKey) => {
                      const resolved = ES.resolveTraceRef
                        ? ES.resolveTraceRef(traceKey, plotSnapId)
                        : { trace: state.snapshot?.traces?.[traceKey], isExternal: false, snapshotName: '', traceId: traceKey };
                      const tr = resolved?.trace;
                      if (!tr) return;
                      const baseLabel = tr.name || String(resolved.traceId || traceKey).toUpperCase();
                      const label = resolved.isExternal && resolved.snapshotName
                        ? `${baseLabel} [${resolved.snapshotName}]`
                        : baseLabel;
                      sources.push({ value: traceKey, label });
                    });
                    return sources;
                  }

                  function updatePlotCursorsUI(cfgOrMembers) {
                    const members = normalizeMembers(cfgOrMembers);
                    if (members.length === 0) return;
                    const gs = GS();

                    const primaryCfg = members[0].widgetConfig || {};
                    const srcSel = document.getElementById('selectCursorSource');
                    srcSel.innerHTML = '';
                    const addedSources = getAddedPlotTraceSources(primaryCfg);
                    const currentSrc = commonValue(members, (m) => {
                      const c = m.widgetConfig?.binding?.cursors || {};
                      return c.source || m.widgetConfig?.binding?.trace_ids?.[0] || '';
                    });

                    if (addedSources.length === 0) {
                      const opt = document.createElement('option');
                      opt.value = '';
                      opt.textContent = '-- Нет добавленных кривых --';
                      srcSel.appendChild(opt);
                    } else {
                      addedSources.forEach((src) => {
                        const opt = document.createElement('option');
                        opt.value = src.value;
                        opt.textContent = src.label;
                        srcSel.appendChild(opt);
                      });
                    }
                    gs.setSelectValueWithMixed(srcSel, currentSrc);

                    renderPlotCursorsList(members);
                  }

                  function renderPlotCursorsList(members) {
                    const listEl = document.getElementById('plotCursorsList');
                    if (!listEl) return;
                    listEl.innerHTML = '';
                    const primaryObj = members[0];
                    const primaryCfg = primaryObj.widgetConfig || {};
                    const lim = primaryObj._currentLimits;
                    const items = ES.cursors?.ensureCursorItems?.(primaryCfg, lim) || [];

                    if (items.length === 0) {
                      listEl.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:6px 4px;">Нет курсоров. Нажмите «+ X» или «+ Y».</div>';
                      return;
                    }

                    const xUnit = lim?.xUnit || 'с';
                    const yUnit = lim?.yUnit || 'В';
                    const availableSources = getAddedPlotTraceSources(primaryCfg);

                    items.forEach((item) => {
                      const axis = (item.axis || 'X').toUpperCase();
                      const isVis = item.visible !== false;
                      const unit = axis === 'X' ? xUnit : yUnit;

                      const card = document.createElement('div');
                      card.className = `cursor-item-card${isVis ? '' : ' is-hidden-trace'}`;

                      const row = document.createElement('div');
                      row.className = 'cursor-item-top';

                      const visBtn = document.createElement('button');
                      visBtn.type = 'button';
                      visBtn.className = `snap-icon-btn${isVis ? ' active' : ''}`;
                      visBtn.textContent = isVis ? '👁' : '🚫';
                      visBtn.title = isVis ? 'Скрыть курсор' : 'Показать курсор';
                      visBtn.addEventListener('click', () => {
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.visible = !isVis;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true, updateInspector: true });
                        ES.cursors?.updateAllCursorInfoWidgets?.(primaryCfg.widget_id);
                      });

                      const badge = document.createElement('span');
                      badge.className = `cursor-axis-badge ${axis === 'X' ? 'axis-x' : 'axis-y'}`;
                      badge.textContent = axis;

                      const lblIn = document.createElement('input');
                      lblIn.type = 'text';
                      lblIn.className = 'cursor-label-input';
                      lblIn.value = item.label || item.id;
                      lblIn.title = 'Метка курсора';
                      lblIn.addEventListener('change', (e) => {
                        const nextLbl = e.target.value.trim() || item.id;
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.label = nextLbl;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true, updateInspector: true });
                        ES.cursors?.updateAllCursorInfoWidgets?.(primaryCfg.widget_id);
                      });

                      const colorIn = document.createElement('input');
                      colorIn.type = 'color';
                      colorIn.className = 'trace-color-input';
                      colorIn.value = item.color || (axis === 'X' ? '#00FFFF' : '#FF00FF');
                      colorIn.title = 'Цвет курсора';
                      colorIn.addEventListener('input', (e) => {
                        const col = e.target.value;
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.color = col;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true, skipInspector: true });
                        ES.cursors?.updateAllCursorInfoWidgets?.(primaryCfg.widget_id);
                      });

                      const styleSel = document.createElement('select');
                      styleSel.className = 'trace-style-select';
                      styleSel.style.width = '54px';
                      styleSel.title = 'Стиль линии';
                      [
                        ['solid', '───'],
                        ['dashed', '- - -'],
                        ['dotted', '····'],
                        ['dashdot', '-·-·'],
                      ].forEach(([val, lbl]) => {
                        const opt = document.createElement('option');
                        opt.value = val;
                        opt.textContent = lbl;
                        if ((item.line_style || 'dashed') === val) opt.selected = true;
                        styleSel.appendChild(opt);
                      });
                      styleSel.addEventListener('change', (e) => {
                        const ls = e.target.value;
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.line_style = ls;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true });
                      });

                      const valIn = document.createElement('input');
                      valIn.type = 'text';
                      valIn.className = 'cursor-val-input';
                      valIn.setAttribute('data-cursor-val-id', item.id);
                      valIn.value = formatSi(item.value ?? 0, unit);
                      valIn.title = 'Положение курсора (поддерживает СИ-приставки)';
                      valIn.addEventListener('change', (e) => {
                        const parsed = ES.utils.parseEngineeringNumber(e.target.value);
                        if (parsed === null) {
                          valIn.value = formatSi(item.value ?? 0, unit);
                          return;
                        }
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.value = parsed;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true, updateInspector: true });
                        ES.cursors?.updateAllCursorInfoWidgets?.(primaryCfg.widget_id);
                      });

                      const delBtn = document.createElement('button');
                      delBtn.type = 'button';
                      delBtn.className = 'snap-icon-btn danger';
                      delBtn.textContent = '✕';
                      delBtn.title = 'Удалить курсор';
                      delBtn.addEventListener('click', () => {
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          m.widgetConfig.binding.cursors.items = list.filter((c) => c.id !== item.id);
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true, updateInspector: true });
                        ES.cursors?.updateAllCursorInfoWidgets?.(primaryCfg.widget_id);
                      });

                      row.appendChild(visBtn);
                      row.appendChild(badge);
                      row.appendChild(lblIn);
                      row.appendChild(colorIn);
                      row.appendChild(styleSel);
                      row.appendChild(valIn);
                      row.appendChild(delBtn);

                      const bottomRow = document.createElement('div');
                      bottomRow.className = 'cursor-item-bottom';
                      const srcLbl = document.createElement('span');
                      srcLbl.textContent = 'Канал:';
                      const srcSel = document.createElement('select');
                      srcSel.className = 'cursor-source-select';
                      srcSel.title = 'Канал привязки для этого курсора';

                      const defOpt = document.createElement('option');
                      defOpt.value = '';
                      defOpt.textContent = 'По умолчанию (графика)';
                      srcSel.appendChild(defOpt);
                      availableSources.forEach((src) => {
                        const opt = document.createElement('option');
                        opt.value = src.value;
                        opt.textContent = src.label;
                        if ((item.source || '') === src.value) opt.selected = true;
                        srcSel.appendChild(opt);
                      });
                      srcSel.addEventListener('change', (e) => {
                        const val = e.target.value;
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.source = val || '';
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true });
                        ES.cursors?.updateAllCursorInfoWidgets?.(primaryCfg.widget_id);
                      });

                      bottomRow.appendChild(srcLbl);
                      bottomRow.appendChild(srcSel);

                      const labelRow = document.createElement('div');
                      labelRow.className = 'cursor-item-bottom';
                      labelRow.style.marginTop = '4px';
                      labelRow.style.gap = '6px';

                      const showLblChk = document.createElement('input');
                      showLblChk.type = 'checkbox';
                      showLblChk.checked = item.show_label !== undefined
                        ? Boolean(item.show_label)
                        : Boolean(primaryCfg.binding?.show_cursor_labels);
                      showLblChk.title = 'Показывать подпись со значением на графике';
                      showLblChk.addEventListener('change', (e) => {
                        const checked = e.target.checked;
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.show_label = checked;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true });
                      });

                      const showLblSpan = document.createElement('label');
                      showLblSpan.style.display = 'inline-flex';
                      showLblSpan.style.alignItems = 'center';
                      showLblSpan.style.gap = '3px';
                      showLblSpan.style.fontSize = '11px';
                      showLblSpan.style.cursor = 'pointer';
                      showLblSpan.appendChild(showLblChk);
                      showLblSpan.appendChild(document.createTextNode('Подпись'));

                      const fontLbl = document.createElement('span');
                      fontLbl.textContent = 'Шрифт:';
                      fontLbl.style.fontSize = '11px';
                      const fontIn = document.createElement('input');
                      fontIn.type = 'number';
                      fontIn.min = '6';
                      fontIn.max = '36';
                      fontIn.step = '1';
                      fontIn.style.width = '46px';
                      fontIn.value = item.font_size ?? primaryCfg.binding?.cursor_font_size ?? 9;
                      fontIn.title = 'Размер шрифта подписи (pt)';
                      fontIn.addEventListener('change', (e) => {
                        const sz = parseInt(e.target.value, 10);
                        if (isNaN(sz) || sz < 6 || sz > 36) return;
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) target.font_size = sz;
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true });
                      });

                      const posLbl = document.createElement('span');
                      posLbl.textContent = axis === 'X' ? 'Поз. Y:' : 'Поз. X:';
                      posLbl.style.fontSize = '11px';
                      const posIn = document.createElement('input');
                      posIn.type = 'number';
                      posIn.min = '0.02';
                      posIn.max = '1.0';
                      posIn.step = '0.02';
                      posIn.style.width = '54px';
                      const defaultPos = axis === 'X'
                        ? (primaryCfg.binding?.cursor_label_y ?? 0.96)
                        : 0.02;
                      posIn.value = item.label_pos ?? item.label_y ?? defaultPos;
                      posIn.title = axis === 'X' ? 'Позиция подписи по оси Y (0.02..1.0)' : 'Позиция подписи по оси X (0.02..1.0)';
                      posIn.addEventListener('change', (e) => {
                        const raw = parseFloat(String(e.target.value).replace(',', '.'));
                        if (isNaN(raw)) return;
                        const clamped = Math.max(0.02, Math.min(1.0, raw));
                        posIn.value = clamped;
                        GS().applyToActive((m) => {
                          const list = ES.cursors?.ensureCursorItems?.(m.widgetConfig, m._currentLimits) || [];
                          const target = list.find((c) => c.id === item.id);
                          if (target) {
                            target.label_pos = clamped;
                            if (axis === 'X') target.label_y = clamped;
                          }
                          return 'rebuild';
                        }, { expectedType: 'plot', rebuild: true });
                      });

                      labelRow.appendChild(showLblSpan);
                      labelRow.appendChild(fontLbl);
                      labelRow.appendChild(fontIn);
                      labelRow.appendChild(posLbl);
                      labelRow.appendChild(posIn);

                      card.appendChild(row);
                      card.appendChild(bottomRow);
                      card.appendChild(labelRow);
                      listEl.appendChild(card);
                    });
                  }

                  function updateCursorReadouts() {}
                  function updateCursorInputFields() {}

                  function updateCursorReadouts(cCfg, plotCfg) {
                    const x1yEl = document.getElementById('readoutX1Y');
                    const x2yEl = document.getElementById('readoutX2Y');
                    const dxEl = document.getElementById('readoutDx');
                    const invDxEl = document.getElementById('readoutInvDx');
                    const dyEl = document.getElementById('readoutDy');

                    const mode = cCfg?.mode || 'OFF';
                    if (mode === 'OFF') {
                      if (x1yEl) x1yEl.textContent = '-';
                      if (x2yEl) x2yEl.textContent = '-';
                      if (dxEl) dxEl.textContent = '-';
                      if (invDxEl) invDxEl.textContent = '-';
                      if (dyEl) dyEl.textContent = '-';
                      return;
                    }

                    let boundTrace = null;
                    const tid = cCfg?.source || plotCfg?.binding?.trace_ids?.[0];
                    if (tid && state.snapshot?.traces) {
                      boundTrace = findTrace(state.snapshot, tid);
                    }

                    const xUnit = boundTrace?.x_unit || 'с';
                    const yUnit = boundTrace?.y_unit || 'В';

                    if ((mode === 'X' || mode === 'XY') && cCfg.x1 !== undefined && cCfg.x2 !== undefined) {
                      const dx = Math.abs(cCfg.x2 - cCfg.x1);
                      if (dxEl) dxEl.textContent = formatSi(dx, xUnit);
                      if (invDxEl) {
                        if (xUnit === 'с' || xUnit === 's') {
                          invDxEl.textContent = dx > 0 ? formatFreq(1 / dx) : '-';
                        } else {
                          invDxEl.textContent = '-';
                        }
                      }

                      if (boundTrace) {
                        const yAtX1 = getTraceYAtX(boundTrace, cCfg.x1);
                        const yAtX2 = getTraceYAtX(boundTrace, cCfg.x2);
                        if (x1yEl) x1yEl.textContent = `${formatSi(cCfg.x1, xUnit)} → ${yAtX1 !== null ? formatSi(yAtX1, yUnit) : '-'}`;
                        if (x2yEl) x2yEl.textContent = `${formatSi(cCfg.x2, xUnit)} → ${yAtX2 !== null ? formatSi(yAtX2, yUnit) : '-'}`;
                        if (mode === 'X' && yAtX1 !== null && yAtX2 !== null && dyEl) {
                          dyEl.textContent = formatSi(Math.abs(yAtX2 - yAtX1), yUnit);
                        }
                      } else {
                        if (x1yEl) x1yEl.textContent = formatSi(cCfg.x1, xUnit);
                        if (x2yEl) x2yEl.textContent = formatSi(cCfg.x2, xUnit);
                      }
                    } else {
                      if (x1yEl) x1yEl.textContent = '-';
                      if (x2yEl) x2yEl.textContent = '-';
                      if (dxEl) dxEl.textContent = '-';
                      if (invDxEl) invDxEl.textContent = '-';
                    }

                    if (mode === 'Y' || mode === 'XY') {
                      if (cCfg.y1 !== undefined && cCfg.y2 !== undefined) {
                        const dy = Math.abs(cCfg.y2 - cCfg.y1);
                        if (dyEl) dyEl.textContent = formatSi(dy, yUnit);
                      } else if (dyEl) {
                        dyEl.textContent = '-';
                      }
                    }
                  }

                  function updateCursorInputFields(cCfg, plotCfg) {
                    const x1In = document.getElementById('cursorX1Input');
                    const x2In = document.getElementById('cursorX2Input');
                    const y1In = document.getElementById('cursorY1Input');
                    const y2In = document.getElementById('cursorY2Input');

                    let boundTrace = null;
                    const tid = cCfg?.source || plotCfg?.binding?.trace_ids?.[0];
                    if (tid && state.snapshot?.traces) {
                      boundTrace = findTrace(state.snapshot, tid);
                    }
                    const xUnit = boundTrace?.x_unit || 'с';
                    const yUnit = boundTrace?.y_unit || 'В';

                    if (x1In) x1In.value = cCfg.x1 !== undefined ? formatSi(cCfg.x1, xUnit) : '';
                    if (x2In) x2In.value = cCfg.x2 !== undefined ? formatSi(cCfg.x2, xUnit) : '';
                    if (y1In) y1In.value = cCfg.y1 !== undefined ? formatSi(cCfg.y1, yUnit) : '';
                    if (y2In) y2In.value = cCfg.y2 !== undefined ? formatSi(cCfg.y2, yUnit) : '';
                  }

                    function updatePlotLimitsUI(plotObjOrMembers) {
                      const members = normalizeMembers(plotObjOrMembers);
                      if (members.length === 0) return;
                      const gs = GS();

                      const autoChk = document.getElementById('plotAutoLimits');
                      const manSec = document.getElementById('manualLimitsSection');
                      const xminIn = document.getElementById('plotXmin');
                      const xmaxIn = document.getElementById('plotXmax');
                      const yminIn = document.getElementById('plotYmin');
                      const ymaxIn = document.getElementById('plotYmax');
                      const logXChk = document.getElementById('plotLogX');
                      const logYChk = document.getElementById('plotLogY');

                      gs.setCheckboxWithMixed(logXChk, commonBool(members, (m) => Boolean(m.widgetConfig?.binding?.log_x)));
                      gs.setCheckboxWithMixed(logYChk, commonBool(members, (m) => Boolean(m.widgetConfig?.binding?.log_y)));

                      const autoState = commonBool(
                        members,
                        (m) => m.widgetConfig?.binding?.auto_x !== false && m.widgetConfig?.binding?.auto_y !== false
                      );
                      gs.setCheckboxWithMixed(autoChk, autoState);
                      manSec.classList.toggle('disabled', !autoState.mixed && autoState.value);

                      const fmtLim = (m, key, isY) => {
                        const lim = m._currentLimits;
                        if (!lim) return '';
                        if (isY) {
                          const isIntY = Math.abs(lim.ymin - Math.round(lim.ymin)) < 1e-5 && Math.abs(lim.ymax - Math.round(lim.ymax)) < 1e-5;
                          return formatSi(lim[key], lim.yUnit, isIntY ? 0 : 2);
                        }
                        return formatSi(lim[key], lim.xUnit);
                      };

                      xminIn.value = commonValue(members, (m) => fmtLim(m, 'xmin', false));
                      xmaxIn.value = commonValue(members, (m) => fmtLim(m, 'xmax', false));
                      yminIn.value = commonValue(members, (m) => fmtLim(m, 'ymin', true));
                      ymaxIn.value = commonValue(members, (m) => fmtLim(m, 'ymax', true));
                    }

                      function updateCursorInfoTargetSelect(cfgOrMembers) {
                        const members = normalizeMembers(cfgOrMembers);
                        if (members.length === 0) return;
                        const gs = GS();
                        const sel = document.getElementById('selectCursorTargetPlot');
                        sel.innerHTML = '';
                        const plots = (state.template?.widgets || []).filter(w => w.widget_type === 'plot');
                        for (const p of plots) {
                          const opt = document.createElement('option');
                          opt.value = p.widget_id;
                          opt.textContent = p.title || p.widget_id;
                          sel.appendChild(opt);
                        }
                        const commonTarget = commonValue(members, (m) => m.widgetConfig?.binding?.plot_id || '');
                        gs.setSelectValueWithMixed(sel, commonTarget);
                        sel.onchange = () => {
                          const val = sel.value;
                          if (!val || val === gs.MIXED_VALUE) return;
                          gs.applyToActive((m) => {
                            m.widgetConfig.binding = m.widgetConfig.binding || {};
                            m.widgetConfig.binding.plot_id = val;
                            return 'rebuild';
                          }, { expectedType: 'cursor_info', rebuild: true, updateInspector: true });
                        };

                        updateCursorInfoDetailsUI(members);
                      }

                      function updateCursorInfoDetailsUI(members) {
                        const cursListEl = document.getElementById('cursorInfoCursorsList');
                        const deltasListEl = document.getElementById('cursorInfoDeltasList');
                        const selA = document.getElementById('selectDeltaCursorA');
                        const selB = document.getElementById('selectDeltaCursorB');
                        if (!cursListEl || !deltasListEl || !selA || !selB) return;

                        cursListEl.innerHTML = '';
                        deltasListEl.innerHTML = '';
                        selA.innerHTML = '';
                        selB.innerHTML = '';

                        const primaryCfg = members[0].widgetConfig || {};
                        const targetPlotId = primaryCfg.binding?.plot_id;
                        const targetPlotCfg = (state.template?.widgets || []).find((w) => w.widget_id === targetPlotId)
                          || (state.template?.widgets || []).find((w) => w.widget_type === 'plot');

                        if (!targetPlotCfg) {
                          cursListEl.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:4px;">Нет целевого графика</div>';
                          return;
                        }

                        const plotObj = state.canvas?.getObjects?.().find((o) => o.widgetId === targetPlotCfg.widget_id);
                        const allCursors = ES.cursors?.ensureCursorItems?.(targetPlotCfg, plotObj?._currentLimits) || [];

                        if (allCursors.length === 0) {
                          cursListEl.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:4px;">На графике нет курсоров</div>';
                        } else {
                          allCursors.forEach((c) => {
                            const row = document.createElement('label');
                            row.className = 'metrics-field-item';
                            const chkState = commonArrayMembership(
                              members,
                              (m) => {
                                const b = m.widgetConfig?.binding || {};
                                return Array.isArray(b.cursor_ids) ? b.cursor_ids : allCursors.map((x) => x.id);
                              },
                              c.id
                            );
                            row.innerHTML = `
                              <span class="metrics-field-left">
                                <input type="checkbox" value="${c.id}">
                                <span class="cursor-axis-badge ${c.axis === 'Y' ? 'axis-y' : 'axis-x'}">${c.axis || 'X'}</span>
                                <span class="metrics-field-name">${c.label || c.id}</span>
                              </span>
                            `;
                            const chk = row.querySelector('input[type="checkbox"]');
                            GS().setCheckboxWithMixed(chk, chkState);
                            chk.addEventListener('change', (e) => {
                              const checked = e.target.checked;
                              GS().applyToActive((m) => {
                                m.widgetConfig.binding = m.widgetConfig.binding || {};
                                if (!Array.isArray(m.widgetConfig.binding.cursor_ids)) {
                                  m.widgetConfig.binding.cursor_ids = allCursors.map((x) => x.id);
                                }
                                const arr = m.widgetConfig.binding.cursor_ids;
                                const idx = arr.indexOf(c.id);
                                if (checked) {
                                  if (idx < 0) arr.push(c.id);
                                } else {
                                  if (idx >= 0) arr.splice(idx, 1);
                                }
                                return 'rebuild';
                              }, { expectedType: 'cursor_info', rebuild: true });
                            });
                            cursListEl.appendChild(row);

                            const optA = document.createElement('option');
                            optA.value = c.id;
                            optA.textContent = `${c.label || c.id} (${c.axis || 'X'})`;
                            selA.appendChild(optA);

                            const optB = document.createElement('option');
                            optB.value = c.id;
                            optB.textContent = `${c.label || c.id} (${c.axis || 'X'})`;
                            selB.appendChild(optB);
                          });
                          if (allCursors.length >= 2) {
                            selB.selectedIndex = 1;
                          }
                        }

                        // Список добавленных дельт
                        const deltas = primaryCfg.binding?.deltas || [];
                        if (deltas.length === 0) {
                          deltasListEl.innerHTML = '<div style="font-size:11px;color:#94A3B8;padding:4px;">Нет добавленных дельт</div>';
                        } else {
                          deltas.forEach((d, dIdx) => {
                            const ca = allCursors.find((c) => c.id === d.cursor_a);
                            const cb = allCursors.find((c) => c.id === d.cursor_b);
                            const labelText = `Δ (${cb ? (cb.label || cb.id) : d.cursor_b} − ${ca ? (ca.label || ca.id) : d.cursor_a})`;
                            const row = document.createElement('div');
                            row.className = 'trace-added-row';
                            row.innerHTML = `<span style="flex:1;font-size:12px;color:#E2E8F0;">${labelText}</span>`;
                            const delBtn = document.createElement('button');
                            delBtn.type = 'button';
                            delBtn.className = 'snap-icon-btn danger';
                            delBtn.textContent = '✕';
                            delBtn.title = 'Удалить дельту';
                            delBtn.addEventListener('click', () => {
                              GS().applyToActive((m) => {
                                m.widgetConfig.binding = m.widgetConfig.binding || {};
                                const arr = m.widgetConfig.binding.deltas || [];
                                m.widgetConfig.binding.deltas = arr.filter((_, idx) => idx !== dIdx);
                                return 'rebuild';
                              }, { expectedType: 'cursor_info', rebuild: true, updateInspector: true });
                            });
                            row.appendChild(delBtn);
                            deltasListEl.appendChild(row);
                          });
                        }
                      }

                      function refreshWidget(widgetId, keepSelection = true, options = {}) {
                        const skipInspector = Boolean(options?.skipInspector);
                        const existing = state.canvas.getObjects().find(o => o.widgetId === widgetId);
                        const prevSuppress = state._suppressInspectorUpdate;
                        if (keepSelection && skipInspector) {
                          state._suppressInspectorUpdate = true;
                        }
                        try {
                          if (existing) {
                            state.canvas.remove(existing);
                          }
                          const cfg = state.template.widgets.find(w => w.widget_id === widgetId);
                          if (cfg) {
                            ES.widgets.createFabricWidget(cfg);
                            if (keepSelection) {
                              const newObj = state.canvas.getObjects().find(o => o.widgetId === widgetId);
                              if (newObj) {
                                state.canvas.setActiveObject(newObj);
                                state.selectedObject = newObj;
                                if (!skipInspector) {
                                  updateInspectorFromSelectedObject(newObj);
                                }
                              }
                            }
                            state.canvas.requestRenderAll();
                          }
                        } finally {
                          state._suppressInspectorUpdate = prevSuppress;
                        }
                      }

                      function register() {
                        if (!ES.panels) return;
                        ES.panels.register({
                          id: 'inspector',
                          title: 'Свойства',
                          icon: '🎛',
                          defaultDock: 'right',
                          render(container) {
                            const root = document.getElementById('inspectorPanelRoot');
                            if (root) {
                              container.appendChild(root);
                            }
                          },
                        });
                      }

                      ES.inspector = {
                        register,
                        onObjectSelected,
                        onSelectionCleared,
                        showCanvasPropsPanel,
                        updateInspectorFromSelectedObject,
                        updatePlaceholderSelectOptions,
                        updateMetricsTableUI,
                        updateMathPreview,
                        updatePlotTracesUI,
                        updatePlotCursorsUI,
                        updateCursorReadouts,
                        updateCursorInputFields,
                        updatePlotLimitsUI,
                        updateCursorInfoTargetSelect,
                        refreshWidget,
                        openTracePickerModal,
                        closeTracePickerModal,
                      };
                    }) ();
