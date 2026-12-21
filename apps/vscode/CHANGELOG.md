# Changelog — MRCP Engine (VS Code)

## 2.8.0 — 2026-12-20

Inclusão de ferramentas, sem remover nem alterar o comportamento existente:

- Micro-métricas por função (estilo Lizard): complexidade ciclomática
  contando `&&`, `||` e `??`, complexidade cognitiva, NLOC, tokens,
  profundidade de aninhamento e contagem de parâmetros, medidos no corpo
  completo da função, sem vazamento de funções aninhadas.
- CodeLens novo: `MRCP: CCN · NLOC · Nesting · Params` acima de cada
  função, com complexidade cognitiva, tokens e perdão no tooltip.
  Substitui a estimativa antiga baseada só na linha da assinatura.
- Perdão granular `// mrcp-forgive[ccn, nesting]: motivo` (e `#lizard
  forgives`), por métrica, mantendo a função no grafo de impacto.
- Python e Go deixam de ter complexidade fixa e passam a ser medidos.

Painéis, cockpit, comandos e configurações das versões anteriores
permanecem iguais.
