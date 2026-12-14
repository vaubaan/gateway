/**
 * The foot of a macro-action's card (website spec §2.3, section 2): its permissions, each to its
 * anchor on the page, then the tools that touch them, so "which macro-action covers this tool?"
 * is answered on the card.
 */
import { Fragment } from 'react';

import type { PluginInfo } from './info';
import { macroActionCover, riskAnchorOf } from './macro-actions';
import { Mono } from './marks';
import { plural } from './page-data';

export function MacroActionCoverView({
  plugin,
  action,
}: {
  plugin: PluginInfo;
  action: PluginInfo['macroActions'][number];
}) {
  const cover = macroActionCover(plugin, action);
  return (
    <div className="pp-cov">
      <p className="pp-ct">{plural(cover.permissions.length, 'permission', 'permissions')}</p>
      <p className="pp-cvl" data-cover="permissions">
        {cover.permissions.map((permission, i) => (
          <Fragment key={permission.id}>
            {i > 0 && ', '}
            <a href={`#${riskAnchorOf(permission.id)}`}>{permission.label}</a>
          </Fragment>
        ))}
      </p>
      {cover.tools.length > 0 && (
        <>
          <p className="pp-ct">{plural(cover.tools.length, 'tool', 'tools')}</p>
          <p className="pp-cvl" data-cover="tools">
            {cover.tools.map((tool, i) => (
              <Fragment key={tool}>
                {i > 0 && ', '}
                <Mono>{tool}</Mono>
              </Fragment>
            ))}
          </p>
        </>
      )}
    </div>
  );
}
