/**
 * lib/task-runner/completions.js
 *
 * Shell completion generators (PowerShell, Zsh, Bash) tailored to the detected package manager.
 */

function generatePowerShellCompletion(registry) {
  const pm = registry.pm.name;
  const varName = `$eakTasks_${registry.slug.replace(/[^a-zA-Z0-9_]/g, "_")}`;
  const taskObjects = registry.allTasks
    .map(
      (t) =>
        `        [PSCustomObject]@{ Name = '${t.name}'; Desc = '${String(t.description || t.command).replace(/'/g, "''")}'; Category = '${(t.tags || []).join(", ")}' }`,
    )
    .join("\n");

  return `# =========================================================
# ${registry.appName} Task Runner Autocomplete for PowerShell (${pm} + eak)
# Add this to your PowerShell Profile: $PROFILE
# =========================================================

${varName} = @(
${taskObjects}
)

Register-ArgumentCompleter -Native -CommandName '${pm}' -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)

    $elements = $commandAst.Elements
    if ($elements.Count -ge 3 -and $elements[1].Value -eq 'run') {
        $subCmd = $elements[2].Value
        if ($subCmd -eq 'task' -or $subCmd -eq 'menu' -or $subCmd -eq 's') {
            ${varName} | Where-Object { $_.Name -like "$wordToComplete*" } | ForEach-Object {
                [System.Management.Automation.CompletionResult]::new(
                    $_.Name, $_.Name, 'ParameterValue', "$($_.Name) - $($_.Desc)"
                )
            }
        }
    } elseif ($elements.Count -ge 2) {
        $subCmd = $elements[1].Value
        if ($subCmd -eq 'task' -or $subCmd -eq 'menu' -or $subCmd -eq 's' -or $subCmd -eq 'run') {
            ${varName} | Where-Object { $_.Name -like "$wordToComplete*" } | ForEach-Object {
                [System.Management.Automation.CompletionResult]::new(
                    $_.Name, $_.Name, 'ParameterValue', "$($_.Name) - $($_.Desc)"
                )
            }
        }
    }
}

Register-ArgumentCompleter -Native -CommandName 'eak' -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)
    $elements = $commandAst.Elements
    if ($elements.Count -ge 2 -and ($elements[1].Value -eq 'menu' -or $elements[1].Value -eq 'task' -or $elements[1].Value -eq 's')) {
        ${varName} | Where-Object { $_.Name -like "$wordToComplete*" } | ForEach-Object {
            [System.Management.Automation.CompletionResult]::new(
                $_.Name, $_.Name, 'ParameterValue', "$($_.Name) - $($_.Desc)"
            )
        }
    }
}
`;
}

function generateZshCompletion(registry) {
  const pm = registry.pm.name;
  const fnName = `_eak_${registry.slug.replace(/[^a-zA-Z0-9_]/g, "_")}_tasks`;
  const taskLines = registry.allTasks
    .map((t) => `    "${t.name}:${String(t.description || t.command).replace(/"/g, '\\"')}"`)
    .join("\n");

  return `#compdef ${pm} eak task s menu

${fnName}() {
    local -a tasks
    tasks=(
${taskLines}
    )
    _describe -t tasks '${registry.appName} tasks' tasks
}

compdef ${fnName} task
compdef ${fnName} menu
compdef ${fnName} s
`;
}

function generateBashCompletion(registry) {
  const pm = registry.pm.name;
  const fnName = `_eak_${registry.slug.replace(/[^a-zA-Z0-9_]/g, "_")}_completions`;
  const taskNames = registry.allTasks.map((t) => t.name).join(" ");

  return `#!/usr/bin/env bash
${fnName}() {
    local cur
    cur="\${COMP_WORDS[COMP_CWORD]}"
    local tasks="${taskNames}"
    COMPREPLY=( $(compgen -W "\${tasks}" -- "\${cur}") )
}

complete -F ${fnName} task
complete -F ${fnName} menu
complete -F ${fnName} s
complete -F ${fnName} ${pm}
`;
}

module.exports = {
  generatePowerShellCompletion,
  generateZshCompletion,
  generateBashCompletion,
};
