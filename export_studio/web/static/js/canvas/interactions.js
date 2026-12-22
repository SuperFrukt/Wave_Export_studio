/**
 * Export Studio — Интерактивное управление объектами холста:
 * Lock/Unlock, Copy/Paste/Duplicate, выравнивание, контекстное меню, Smart Guides, moving/scaling/modified
 */
(function () {
  'use strict';

  const ES = (window.ExportStudio = window.ExportStudio || {});
  const { state, showStatus } = ES;

  function toggleLockSelectedWidget(forceState) {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor) {
      showStatus('Сначала выделите виджет на холсте для блокировки');
      return;
    }

    const applyLockToObj = (obj, locked) => {
      if (!obj.widgetConfig) return;
      obj.widgetConfig.locked = locked;
      obj.set({
        lockMovementX: locked,
        lockMovementY: locked,
        lockScalingX: locked,
        lockScalingY: locked,
        lockRotation: locked,
        hasControls: !locked,
        hoverCursor: locked ? 'not-allowed' : 'move',
      });
      obj.setCoords();
      ES.widgets?.syncObjectToTemplate?.(obj);
    };

    if (active.type === 'activeSelection') {
      const members = active.getObjects().filter((o) => o.widgetId && o.widgetConfig);
      if (members.length === 0) return;
      const anyUnlocked = members.some((m) => !m.widgetConfig.locked);
      const isLocked = forceState !== undefined ? Boolean(forceState) : anyUnlocked;
      members.forEach((m) => applyLockToObj(m, isLocked));
      state.canvas.requestRenderAll();

      const chk = document.getElementById('propWidgetLocked');
      if (chk) {
        chk.checked = isLocked;
        chk.indeterminate = false;
      }
      const lockBtn = document.getElementById('btnLockWidget');
      if (lockBtn) {
        lockBtn.textContent = isLocked ? '🔒' : '🔓';
        lockBtn.classList.toggle('active', isLocked);
      }
      const ctxTxt = document.getElementById('ctxLockText');
      if (ctxTxt) ctxTxt.textContent = isLocked ? '🔓 Разблокировать' : '🔒 Заблокировать';

      ES.saveUndoState();
      ES.commands?.refreshStates?.();
      ES.layersPanel?.refresh?.();
      showStatus(isLocked ? `Заблокировано виджетов: ${members.length}` : `Разблокировано виджетов: ${members.length}`);
      return;
    }

    if (!active.widgetConfig) {
      showStatus('Сначала выделите виджет на холсте для блокировки');
      return;
    }
    const isLocked = forceState !== undefined ? Boolean(forceState) : !active.widgetConfig.locked;
    applyLockToObj(active, isLocked);
    state.canvas.requestRenderAll();

    const chk = document.getElementById('propWidgetLocked');
    if (chk) {
      chk.checked = isLocked;
      chk.indeterminate = false;
    }
    const lockBtn = document.getElementById('btnLockWidget');
    if (lockBtn) {
      lockBtn.textContent = isLocked ? '🔒' : '🔓';
      lockBtn.classList.toggle('active', isLocked);
    }
    const ctxTxt = document.getElementById('ctxLockText');
    if (ctxTxt) ctxTxt.textContent = isLocked ? '🔓 Разблокировать' : '🔒 Заблокировать';

    ES.saveUndoState();
    ES.commands?.refreshStates?.();
    ES.layersPanel?.refresh?.();
    showStatus(isLocked ? 'Виджет заблокирован от сдвига (Lock)' : 'Виджет разблокирован');
  }

  function copySelected() {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor) {
      showStatus('Сначала выделите виджет на холсте для копирования');
      return;
    }

    if (active.type === 'activeSelection') {
      const objs = active.getObjects().filter(o => o.widgetId && o.widgetConfig);
      if (objs.length === 0) {
        showStatus('Нет доступных виджетов для копирования');
        return;
      }
      state.clipboard = {
        isGroup: true,
        widgets: objs.map(o => JSON.parse(JSON.stringify(o.widgetConfig))),
      };
      state._pasteCount = 0;
      showStatus(`Скопирована группа виджетов (${objs.length} шт.)`);
    } else if (active.widgetConfig) {
      state.clipboard = {
        isGroup: false,
        widgets: [JSON.parse(JSON.stringify(active.widgetConfig))],
      };
      state._pasteCount = 0;
      showStatus(`Скопировано в буфер: ${active.widgetType} (${active.widgetConfig.title || active.widgetId})`);
    }
    ES.commands?.refreshStates?.();
  }

  function paste() {
    if (!state.clipboard || !state.clipboard.widgets || state.clipboard.widgets.length === 0 || !state.template) {
      showStatus('Буфер обмена пуст (скопируйте виджет через Ctrl+C)');
      return;
    }

    state._pasteCount = (state._pasteCount || 0) + 1;
    const offset = state._pasteCount * (state.gridSize || 20);

    const canvasW = state.template.canvas?.width || 1920;
    const canvasH = state.template.canvas?.height || 1080;

    const newCreatedObjects = [];

    state.clipboard.widgets.forEach((srcWidget, idx) => {
      const clone = JSON.parse(JSON.stringify(srcWidget));
      clone.widget_id = `${clone.widget_type}_${Date.now().toString(36)}_${idx}`;
      clone.locked = false;
      clone.rect = [...clone.rect];
      const maxW = canvasW - clone.rect[2];
      const maxH = canvasH - clone.rect[3];
      clone.rect[0] = Math.max(0, Math.min(maxW, clone.rect[0] + offset));
      clone.rect[1] = Math.max(0, Math.min(maxH, clone.rect[1] + offset));
      clone.z_order = state.template.widgets.length + 1;

      state.template.widgets.push(clone);
      ES.createFabricWidget(clone);

      const fObj = state.canvas.getObjects().find(o => o.widgetId === clone.widget_id);
      if (fObj) newCreatedObjects.push(fObj);
    });

    ES.saveUndoState();

    if (newCreatedObjects.length > 1) {
      const newSel = new fabric.ActiveSelection(newCreatedObjects, { canvas: state.canvas });
      state.canvas.setActiveObject(newSel);
      state.canvas.requestRenderAll();
      showStatus(`Вставлена группа виджетов (${newCreatedObjects.length} шт.)`);
    } else if (newCreatedObjects.length === 1) {
      state.canvas.setActiveObject(newCreatedObjects[0]);
      ES.updateInspectorFromSelectedObject(newCreatedObjects[0]);
      state.canvas.requestRenderAll();
      showStatus(`Вставлен виджет: ${newCreatedObjects[0].widgetType}`);
    }
  }

  function duplicateSelected() {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor || (!active.widgetConfig && active.type !== 'activeSelection')) {
      showStatus('Сначала выделите виджет или группу для дублирования');
      return;
    }
    copySelected();
    paste();
  }

  function alignSelectedWidget(dir) {
    const active = state.canvas.getActiveObject();
    if (!active || active.isPlotCursor) {
      showStatus('Сначала выделите виджет или группу виджетов');
      return;
    }

    if (active.type === 'activeSelection') {
      const objects = active.getObjects().filter(o => o.widgetId && !o.widgetConfig?.locked);
      if (objects.length === 0) {
        showStatus('Все выбранные объекты заблокированы');
        return;
      }

      state.canvas.discardActiveObject();

      const items = objects.map(obj => {
        const w = Math.round(obj.width * (obj.scaleX || 1));
        const h = Math.round(obj.height * (obj.scaleY || 1));
        return {
          obj,
          left: obj.left,
          top: obj.top,
          width: w,
          height: h,
          right: obj.left + w,
          bottom: obj.top + h,
        };
      });

      const minLeft = Math.min(...items.map(it => it.left));
      const maxRight = Math.max(...items.map(it => it.right));
      const minTop = Math.min(...items.map(it => it.top));
      const maxBottom = Math.max(...items.map(it => it.bottom));
      const groupCenterH = Math.round((minLeft + maxRight) / 2);
      const groupCenterV = Math.round((minTop + maxBottom) / 2);

      items.forEach(it => {
        let newL = it.left;
        let newT = it.top;

        switch (dir) {
          case 'left': newL = minLeft; break;
          case 'right': newL = maxRight - it.width; break;
          case 'centerH':
          case 'center_h': newL = Math.round(groupCenterH - it.width / 2); break;
          case 'top': newT = minTop; break;
          case 'bottom': newT = maxBottom - it.height; break;
          case 'centerV':
          case 'center_v': newT = Math.round(groupCenterV - it.height / 2); break;
        }

        if (state.gridSnap) {
          const gs = state.gridSize || 20;
          newL = Math.round(newL / gs) * gs;
          newT = Math.round(newT / gs) * gs;
        }

        const dL = newL - it.obj.left;
        const dT = newT - it.obj.top;

        it.obj.set({ left: newL, top: newT });
        it.obj.setCoords();
        ES.syncObjectToTemplate(it.obj);

        if (it.obj.widgetType === 'plot') {
          shiftPlotCursors(it.obj.widgetId, dL, dT);
          it.obj._prevLeft = newL;
          it.obj._prevTop = newT;
        }
      });

      const newSelection = new fabric.ActiveSelection(objects, { canvas: state.canvas });
      state.canvas.setActiveObject(newSelection);
      state.canvas.requestRenderAll();
      ES.saveUndoState();
      showStatus(`Выравнивание группы (${objects.length}): ${dir}`);
      return;
    }

    if (!active.widgetConfig) return;
    if (active.widgetConfig.locked) {
      showStatus('Виджет заблокирован (снимите замок перед выравниванием)');
      return;
    }

    const canvasW = state.template?.canvas?.width || 1920;
    const canvasH = state.template?.canvas?.height || 1080;
    const objW = Math.round(active.width * (active.scaleX || 1));
    const objH = Math.round(active.height * (active.scaleY || 1));

    let targetL = active.left;
    let targetT = active.top;

    switch (dir) {
      case 'left': targetL = 0; break;
      case 'centerH':
      case 'center_h': targetL = Math.round((canvasW - objW) / 2); break;
      case 'right': targetL = canvasW - objW; break;
      case 'top': targetT = 0; break;
      case 'centerV':
      case 'center_v': targetT = Math.round((canvasH - objH) / 2); break;
      case 'bottom': targetT = canvasH - objH; break;
    }

    if (state.gridSnap) {
      const gs = state.gridSize || 20;
      targetL = Math.round(targetL / gs) * gs;
      targetT = Math.round(targetT / gs) * gs;
    }

    const dL = targetL - active.left;
    const dT = targetT - active.top;

    active.set({ left: targetL, top: targetT });
    active.setCoords();
    ES.syncObjectToTemplate(active);
    ES.updateInspectorFromSelectedObject(active);

    if (active.widgetType === 'plot') {
      shiftPlotCursors(active.widgetId, dL, dT);
      active._prevLeft = targetL;
      active._prevTop = targetT;
      ES.refreshWidget(active.widgetId, true);
    } else {
      state.canvas.requestRenderAll();
    }
    ES.saveUndoState();
    showStatus(`Выравнивание: ${dir}`);
  }

  function showContextMenu(clientX, clientY, targetObj) {
    const menu = document.getElementById('contextMenu');
    if (!menu) return;

    if (targetObj && !targetObj.isPlotCursor && targetObj.widgetId) {
      state.canvas.setActiveObject(targetObj);
      state.selectedObject = targetObj;
      ES.updateInspectorFromSelectedObject(targetObj);
      state.canvas.requestRenderAll();
    }

    const active = state.canvas.getActiveObject();
    const hasActive = !!(active && !active.isPlotCursor && (active.widgetId || active.type === 'activeSelection'));
    const isLocked = !!active?.widgetConfig?.locked;

    const widgetActionIds = [
      'ctxCopy', 'ctxDuplicate', 'ctxLock', 'ctxBringForward', 'ctxSendBackward',
      'ctxAlignLeft', 'ctxAlignCenterH', 'ctxAlignRight', 'ctxAlignTop',
      'ctxAlignCenterV', 'ctxAlignBottom', 'ctxDelete',
    ];
    widgetActionIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = hasActive ? 'flex' : 'none';
    });

    const pasteEl = document.getElementById('ctxPaste');
    if (pasteEl) pasteEl.style.display = state.clipboard ? 'flex' : 'none';

    const ctxLockTxt = document.getElementById('ctxLockText');
    if (ctxLockTxt) ctxLockTxt.textContent = isLocked ? '🔓 Разблокировать' : '🔒 Заблокировать';

    menu.style.display = 'block';
    menu.classList.add('active');

    const winW = window.innerWidth;
    const winH = window.innerHeight;
    const menuW = menu.offsetWidth || 210;
    const menuH = menu.offsetHeight || 320;

    let posX = clientX;
    let posY = clientY;
    if (posX + menuW > winW) posX = Math.max(10, winW - menuW - 10);
    if (posY + menuH > winH) posY = Math.max(10, winH - menuH - 10);

    menu.style.left = `${posX}px`;
    menu.style.top = `${posY}px`;
  }

  function hideContextMenu() {
    const menu = document.getElementById('contextMenu');
    if (menu) {
      menu.classList.remove('active');
      menu.style.display = 'none';
    }
  }

  function onObjectScalingHandler(e) {
    const target = e.target;
    if (!target) return;
    if (target.widgetType === 'plot') {
      updatePlotCursorsDuringScaling(target);
    }
  }

  function updatePlotCursorsDuringScaling(plotObj) {
    const plotId = plotObj.widgetId;
    const curs = state.plotCursors[plotId];
    if (!curs || !plotObj._currentLimits) return;

    const lim = plotObj._currentLimits;
    const currentW = plotObj.width * (plotObj.scaleX || 1);
    const currentH = plotObj.height * (plotObj.scaleY || 1);

    const plotW = Math.max(50, currentW - lim.padLeft - lim.padRight);
    const plotH = Math.max(50, currentH - lim.padTop - lim.padBottom);

    const plotAbsLeft = plotObj.left + lim.padLeft;
    const plotAbsTop = plotObj.top + lim.padTop;

    const items = ES.cursors?.ensureCursorItems?.(plotObj.widgetConfig, lim) || [];
    items.forEach((item) => {
      const cObj = curs[item.id];
      if (!cObj) return;
      if ((item.axis || 'X').toUpperCase() === 'X') {
        const frac = lim.isLogX
          ? ((Math.log10(Math.max(1e-12, item.value)) - lim.logXmin) / lim.logXSpan)
          : ((item.value - lim.xmin) / lim.xSpan);
        cObj.left = plotAbsLeft + Math.max(0, Math.min(1, frac)) * plotW;
        cObj.top = plotAbsTop - 18;
      } else {
        const frac = lim.isLogY
          ? ((Math.log10(Math.max(1e-12, item.value)) - lim.logYmin) / lim.logYSpan)
          : ((item.value - lim.ymin) / lim.ySpan);
        const boxW = Math.max(28, String(item.label || item.id).length * 8 + 12);
        cObj.left = plotAbsLeft - boxW;
        cObj.top = plotAbsTop + plotH - Math.max(0, Math.min(1, frac)) * plotH;
      }
      cObj.setCoords();
    });
  }

  function onObjectMovingHandler(e) {
    const target = e.target;
    if (!target) return;

    if (target.isPlotCursor) {
      ES.handlePlotCursorMoving(target);
      return;
    }

    if (target.widgetConfig?.locked) {
      target.left = target._prevLeft !== undefined ? target._prevLeft : target.left;
      target.top = target._prevTop !== undefined ? target._prevTop : target.top;
      target.setCoords();
      state.canvas.requestRenderAll();
      return;
    }

    if (state.gridSnap) {
      const gs = state.gridSize || 20;
      target.left = Math.round(target.left / gs) * gs;
      target.top = Math.round(target.top / gs) * gs;
    }

    const prevL = target._prevLeft !== undefined ? target._prevLeft : target.left;
    const prevT = target._prevTop !== undefined ? target._prevTop : target.top;
    const dL = target.left - prevL;
    const dT = target.top - prevT;
    target._prevLeft = target.left;
    target._prevTop = target.top;

    if (target.widgetType === 'plot') {
      shiftPlotCursors(target.widgetId, dL, dT);
    } else if (target.type === 'activeSelection') {
      target.forEachObject(obj => {
        if (obj.widgetType === 'plot') {
          shiftPlotCursors(obj.widgetId, dL, dT);
        }
      });
    }

    // Групповой перенос: если перетаскивается отдельный виджет из группы и не зажат Ctrl,
    // двигаем вместе с ним всех остальных участников этой группы.
    if (
      target.type !== 'activeSelection' &&
      target.widgetConfig?.group_id &&
      !state._ctrlDragSingle &&
      (dL !== 0 || dT !== 0)
    ) {
      getGroupMembers(target.widgetConfig.group_id).forEach((sib) => {
        if (sib === target || sib.widgetConfig?.locked) return;
        sib.left += dL;
        sib.top += dT;
        sib._prevLeft = sib.left;
        sib._prevTop = sib.top;
        sib.setCoords();
        if (sib.widgetType === 'plot') {
          shiftPlotCursors(sib.widgetId, dL, dT);
        }
      });
    }

    handleSmartGuides(target);
  }

  function shiftPlotCursors(plotId, dL, dT) {
    const curs = state.plotCursors[plotId];
    if (!curs) return;
    Object.values(curs).forEach(cObj => {
      if (cObj) {
        cObj.left += dL;
        cObj.top += dT;
        cObj.setCoords();
      }
    });
  }

  function handleSmartGuides(target) {
    const snapDist = 7;
    const canvasW = state.canvas.width / state.zoomLevel;
    const canvasH = state.canvas.height / state.zoomLevel;
    state.guides.x = null;
    state.guides.y = null;

    const tBounds = target.getBoundingRect();
    const tLeft = tBounds.left;
    const tCenter = tBounds.left + tBounds.width / 2;
    const tRight = tBounds.left + tBounds.width;
    const tTop = tBounds.top;
    const tMiddle = tBounds.top + tBounds.height / 2;
    const tBottom = tBounds.top + tBounds.height;

    if (Math.abs(tCenter - canvasW / 2) < snapDist) {
      target.left += (canvasW / 2 - tCenter);
      state.guides.x = canvasW / 2;
    }
    if (Math.abs(tMiddle - canvasH / 2) < snapDist) {
      target.top += (canvasH / 2 - tMiddle);
      state.guides.y = canvasH / 2;
    }

    const objects = state.canvas.getObjects();
    for (const obj of objects) {
      if (obj === target || obj.isPlotCursor || obj.name === 'guideLine') continue;
      const oBounds = obj.getBoundingRect();
      const oLeft = oBounds.left;
      const oCenter = oBounds.left + oBounds.width / 2;
      const oRight = oBounds.left + oBounds.width;
      const oTop = oBounds.top;
      const oMiddle = oBounds.top + oBounds.height / 2;
      const oBottom = oBounds.top + oBounds.height;

      if (Math.abs(tLeft - oLeft) < snapDist) {
        target.left += (oLeft - tLeft); state.guides.x = oLeft;
      } else if (Math.abs(tCenter - oCenter) < snapDist) {
        target.left += (oCenter - tCenter); state.guides.x = oCenter;
      } else if (Math.abs(tRight - oRight) < snapDist) {
        target.left += (oRight - tRight); state.guides.x = oRight;
      }

      if (Math.abs(tTop - oTop) < snapDist) {
        target.top += (oTop - tTop); state.guides.y = oTop;
      } else if (Math.abs(tMiddle - oMiddle) < snapDist) {
        target.top += (oMiddle - tMiddle); state.guides.y = oMiddle;
      } else if (Math.abs(tBottom - oBottom) < snapDist) {
        target.top += (oBottom - tBottom); state.guides.y = oBottom;
      }
    }
    state.canvas.requestRenderAll();
  }

  function getObjectCanvasBounds(obj) {
    const m = obj.calcTransformMatrix();
    const hw = (obj.width || 0) / 2;
    const hh = (obj.height || 0) / 2;
    const corners = [
      fabric.util.transformPoint({ x: -hw, y: -hh }, m),
      fabric.util.transformPoint({ x: hw, y: -hh }, m),
      fabric.util.transformPoint({ x: hw, y: hh }, m),
      fabric.util.transformPoint({ x: -hw, y: hh }, m),
    ];
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
  }

  function renderSmartGuides() {
    const ctx = state.canvas.getContext();
    if (!ctx) return;

    const vpt = state.canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
    const zoom = state.zoomLevel || 1;

    // Подсветка каждого участника выделенной группы (в координатах холста через calcTransformMatrix)
    const active = state.canvas.getActiveObject();
    if (active && active.type === 'activeSelection') {
      const members = active.getObjects();
      if (members.length > 1) {
        ctx.save();
        ctx.transform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5]);
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.55)';
        ctx.lineWidth = 1.5 / zoom;
        ctx.setLineDash([5 / zoom, 4 / zoom]);
        members.forEach((m) => {
          const rect = getObjectCanvasBounds(m);
          ctx.strokeRect(rect.left, rect.top, rect.width, rect.height);
        });
        ctx.restore();
      }
    } else if (active && active.widgetConfig?.group_id) {
      // Если выбран отдельный объект внутри группы — рисуем тусклую рамку всей группы
      const members = getGroupMembers(active.widgetConfig.group_id);
      if (members.length > 1) {
        let minL = Infinity;
        let minT = Infinity;
        let maxR = -Infinity;
        let maxB = -Infinity;
        members.forEach((m) => {
          const r = getObjectCanvasBounds(m);
          minL = Math.min(minL, r.left);
          minT = Math.min(minT, r.top);
          maxR = Math.max(maxR, r.left + r.width);
          maxB = Math.max(maxB, r.top + r.height);
        });

        ctx.save();
        ctx.transform(vpt[0], vpt[1], vpt[2], vpt[3], vpt[4], vpt[5]);
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.28)';
        ctx.lineWidth = 1.5 / zoom;
        ctx.setLineDash([6 / zoom, 4 / zoom]);
        ctx.strokeRect(minL - 4 / zoom, minT - 4 / zoom, (maxR - minL) + 8 / zoom, (maxB - minT) + 8 / zoom);
        ctx.restore();
      }
    }

    ctx.save();
    ctx.strokeStyle = '#00E5FF';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    const canvasH = state.canvas.height / state.zoomLevel;
    const canvasW = state.canvas.width / state.zoomLevel;

    if (state.guides.x !== null) {
      ctx.beginPath();
      ctx.moveTo(state.guides.x, 0);
      ctx.lineTo(state.guides.x, canvasH);
      ctx.stroke();
    }
    if (state.guides.y !== null) {
      ctx.beginPath();
      ctx.moveTo(0, state.guides.y);
      ctx.lineTo(canvasW, state.guides.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function onObjectModified(e) {
    state.guides.x = null;
    state.guides.y = null;
    state.canvas.requestRenderAll();

    if (!e.target || e.target.isPlotCursor) {
      if (e.target?.isPlotCursor && e.target.targetPlotId) {
        state._isDraggingPlotCursor = false;
        ES.cursors?.updateAllCursorInfoWidgets?.(e.target.targetPlotId);
      }
      ES.saveUndoState();
      return;
    }

    // ── МНОЖЕСТВЕННОЕ ВЫДЕЛЕНИЕ ИЛИ ГРУППА (ActiveSelection) ──────────────
    if (e.target.type === 'activeSelection') {
      const wasScaled = e.target.scaleX !== 1 || e.target.scaleY !== 1;
      const grpId = e.target.logicalGroupId;
      const memberIds = e.target.getObjects().filter((o) => o.widgetId).map((o) => o.widgetId);
      const members = e.target.getObjects().filter((o) => o.widgetId);

      // discardActiveObject() переносит трансформ ActiveSelection (сдвиг и scaleX/scaleY) в каждый дочерний объект
      state.canvas.discardActiveObject();

      members.forEach((m) => {
        if (m.widgetConfig?.locked) {
          m.setCoords();
          return;
        }
        if (wasScaled || m.scaleX !== 1 || m.scaleY !== 1) {
          let newW = Math.round(m.width * (m.scaleX || 1));
          let newH = Math.round(m.height * (m.scaleY || 1));
          if (state.gridSnap) {
            const gs = state.gridSize || 20;
            newW = Math.max(gs, Math.round(newW / gs) * gs);
            newH = Math.max(gs, Math.round(newH / gs) * gs);
            m.left = Math.round(m.left / gs) * gs;
            m.top = Math.round(m.top / gs) * gs;
          } else {
            m.left = Math.round(m.left);
            m.top = Math.round(m.top);
          }
          m.set({
            width: Math.max(20, newW),
            height: Math.max(20, newH),
            scaleX: 1,
            scaleY: 1,
          });
          m.setCoords();
          ES.syncObjectToTemplate(m);
          ES.refreshWidget(m.widgetId, false);
        } else {
          if (state.gridSnap) {
            const gs = state.gridSize || 20;
            m.set({
              left: Math.round(m.left / gs) * gs,
              top: Math.round(m.top / gs) * gs,
            });
          }
          m.setCoords();
          ES.syncObjectToTemplate(m);
        }
      });

      const updatedMembers = memberIds
        .map((id) => state.canvas.getObjects().find((o) => o.widgetId === id))
        .filter(Boolean);

      if (grpId) {
        selectLogicalGroup(grpId);
      } else if (updatedMembers.length > 1) {
        const sel = new fabric.ActiveSelection(updatedMembers, { canvas: state.canvas });
        sel._prevLeft = sel.left;
        sel._prevTop = sel.top;
        state.canvas.setActiveObject(sel);
      } else if (updatedMembers.length === 1) {
        state.canvas.setActiveObject(updatedMembers[0]);
      }

      state.canvas.requestRenderAll();
      ES.updateInspectorFromSelectedObject?.(state.canvas.getActiveObject());
      ES.layersPanel?.refresh?.();
      ES.saveUndoState();
      return;
    }

    // ── ОДИНОЧНЫЙ ВИДЖЕТ ─────────────────────────────────────────────────
    if (e.target.widgetConfig?.locked) {
      e.target.left = e.target._prevLeft !== undefined ? e.target._prevLeft : e.target.left;
      e.target.top = e.target._prevTop !== undefined ? e.target._prevTop : e.target.top;
      e.target.setCoords();
      state.canvas.requestRenderAll();
      return;
    }

    if (e.target.scaleX !== 1 || e.target.scaleY !== 1) {
      let newW = Math.round(e.target.width * (e.target.scaleX || 1));
      let newH = Math.round(e.target.height * (e.target.scaleY || 1));
      if (state.gridSnap) {
        const gs = state.gridSize || 20;
        newW = Math.max(gs, Math.round(newW / gs) * gs);
        newH = Math.max(gs, Math.round(newH / gs) * gs);
      }
      e.target.set({
        width: newW,
        height: newH,
        scaleX: 1,
        scaleY: 1,
      });
      ES.syncObjectToTemplate(e.target);
      ES.refreshWidget(e.target.widgetId, true);
    } else {
      if (state.gridSnap) {
        const gs = state.gridSize || 20;
        e.target.set({
          left: Math.round(e.target.left / gs) * gs,
          top: Math.round(e.target.top / gs) * gs,
        });
        e.target.setCoords();
      }
      ES.syncObjectToTemplate(e.target);
      ES.updateInspectorFromSelectedObject(e.target);
    }

    if (e.target.widgetType === 'plot') {
      e.target._prevLeft = e.target.left;
      e.target._prevTop = e.target.top;
    }

    if (e.target.widgetConfig?.group_id && !state._ctrlDragSingle) {
      getGroupMembers(e.target.widgetConfig.group_id).forEach((sib) => {
        if (sib !== e.target) {
          sib.setCoords();
          ES.syncObjectToTemplate(sib);
        }
      });
    }

    ES.layersPanel?.refresh?.();
    ES.saveUndoState();
  }

  // ── ЛОГИЧЕСКОЕ ГРУППИРОВАНИЕ ВИДЖЕТОВ ─────────────────────────────────────
  function getGroupMembers(groupId) {
    if (!groupId || !state.canvas) return [];
    return state.canvas.getObjects().filter(
      (o) => o.widgetId && !o.isPlotCursor && o.widgetConfig?.group_id === groupId
    );
  }

  function selectLogicalGroup(groupId) {
    const members = getGroupMembers(groupId);
    if (members.length === 0) return null;
    state.canvas.discardActiveObject();
    if (members.length === 1) {
      state.canvas.setActiveObject(members[0]);
      state.canvas.requestRenderAll();
      return members[0];
    }
    const sel = new fabric.ActiveSelection(members, { canvas: state.canvas });
    sel.isLogicalGroupSelection = true;
    sel.logicalGroupId = groupId;
    sel._prevLeft = sel.left;
    sel._prevTop = sel.top;
    state.canvas.setActiveObject(sel);
    state.canvas.requestRenderAll();
    ES.commands?.refreshStates?.();
    ES.layersPanel?.refresh?.();
    return sel;
  }

  function groupSelected() {
    const active = state.canvas.getActiveObject();
    if (!active || active.type !== 'activeSelection') {
      showStatus('Выделите минимум 2 виджета для группировки (Shift + клик или рамкой)');
      return false;
    }
    const objs = active.getObjects().filter((o) => o.widgetId && o.widgetConfig);
    if (objs.length < 2) return false;

    const grpId = `grp_${Date.now().toString(36)}`;
    state.canvas.discardActiveObject();
    objs.forEach((o) => {
      o.widgetConfig.group_id = grpId;
      ES.syncObjectToTemplate(o);
    });
    selectLogicalGroup(grpId);
    ES.saveUndoState();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
    showStatus(`Сгруппировано виджетов: ${objs.length}`);
    return true;
  }

  function ungroupSelected() {
    const active = state.canvas.getActiveObject();
    if (!active) return false;

    let grpIds = new Set();
    if (active.type === 'activeSelection') {
      active.getObjects().forEach((o) => {
        if (o.widgetConfig?.group_id) grpIds.add(o.widgetConfig.group_id);
      });
    } else if (active.widgetConfig?.group_id) {
      grpIds.add(active.widgetConfig.group_id);
    }

    if (grpIds.size === 0) {
      showStatus('Выбранный объект не входит в группу');
      return false;
    }

    const targets = [];
    grpIds.forEach((gid) => {
      getGroupMembers(gid).forEach((m) => targets.push(m));
    });

    state.canvas.discardActiveObject();
    targets.forEach((m) => {
      m.widgetConfig.group_id = null;
      ES.syncObjectToTemplate(m);
    });
    if (targets.length === 1) {
      state.canvas.setActiveObject(targets[0]);
    }
    state.canvas.requestRenderAll();
    ES.saveUndoState();
    ES.layersPanel?.refresh?.();
    ES.commands?.refreshStates?.();
    showStatus('Группа расформирована');
    return true;
  }

  ES.interactions = {
    toggleLockSelectedWidget,
    copySelected,
    paste,
    duplicateSelected,
    alignSelectedWidget,
    groupSelected,
    ungroupSelected,
    selectLogicalGroup,
    getGroupMembers,
    getObjectCanvasBounds,
    showContextMenu,
    hideContextMenu,
    onObjectScalingHandler,
    updatePlotCursorsDuringScaling,
    onObjectMovingHandler,
    shiftPlotCursors,
    handleSmartGuides,
    renderSmartGuides,
    onObjectModified,
  };
})();
