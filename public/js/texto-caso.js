/* =====================================================================
 * texto-caso.js — lê o relato da Nova operação escrito no MODELO ("Campo: valor", uma linha por campo), SEM IA.
 *   "Vítima:" começa uma ficha nova (dá para pôr várias). Linha sem "Campo:" continua o campo de cima. Campo que o
 *   modelo não conhece (ex.: "Calçado: botina") vai junto, como texto, para as observações da vítima (ou para a
 *   descrição, antes da primeira vítima). Aceita negrito do WhatsApp (*Campo:*), marcadores (-, •) e campo sem acento.
 *   Devolve os campos no MESMO formato do /api/parse-operacao, para o mesmo preenchimento da tela.
 *   API: window.TextoCaso = { MODELO, interpretar(texto, naturezas) → { campos, reconhecidos, faltando } }.
 * ===================================================================== */
(function (raiz) {
  'use strict';

  var MODELO = [
    'Operação: ',
    'Natureza: ',
    'Endereço: ',
    'Coordenada: ',
    'Solicitante: ',
    'Descrição: ',
    'Vítima: ',
    'Idade: ',
    'Sexo: ',
    'Origem: ',
    'Características: ',
    'Roupas: ',
    'Observações: ',
  ].join('\n');

  // nome do campo (sem acento, minúsculo) → [onde, chave]
  var CAMPOS = {
    'operacao': ['op', 'codigo'], 'nome da operacao': ['op', 'codigo'], 'codigo': ['op', 'codigo'],
    'natureza': ['op', 'natureza'], 'tipo': ['op', 'natureza'],
    'endereco': ['op', 'endereco'], 'local': ['op', 'endereco'], 'local da operacao': ['op', 'endereco'],
    'coordenada': ['op', 'coordenada'], 'coordenadas': ['op', 'coordenada'], 'gps': ['op', 'coordenada'],
    'solicitante': ['op', 'solicitante_nome'], 'quem acionou': ['op', 'solicitante_nome'],
    'descricao': ['op', 'descricao'], 'relato': ['op', 'descricao'], 'historico': ['op', 'descricao'],
    'vitima': ['nova', 'nome'], 'desaparecido': ['nova', 'nome'], 'desaparecida': ['nova', 'nome'], 'pessoa desaparecida': ['nova', 'nome'],
    'nome': ['vit', 'nome'], 'idade': ['vit', 'idade'], 'sexo': ['vit', 'sexo'],
    'origem': ['vit', 'origem'], 'natural de': ['vit', 'origem'],
    'caracteristicas': ['vit', 'caracteristicas'], 'caracteristica': ['vit', 'caracteristicas'], 'aparencia': ['vit', 'caracteristicas'],
    'roupas': ['vit', 'roupas'], 'roupa': ['vit', 'roupas'], 'vestimenta': ['vit', 'roupas'], 'vestia': ['vit', 'roupas'],
    'observacoes': ['vit', 'observacoes'], 'observacao': ['vit', 'observacoes'], 'obs': ['vit', 'observacoes'],
  };
  var LIMITES = { codigo: 80, endereco: 300, coordenada: 80, solicitante_nome: 120, descricao: 2000, natureza_outra: 300,
    nome: 80, origem: 120, caracteristicas: 1000, roupas: 1000, observacoes: 2000 };

  function semAcento(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // "Campo: valor" (com negrito do WhatsApp, marcador e espaços opcionais). Campo: só letras e espaços, até 4 palavras.
  var LINHA_CAMPO = /^\s*(?:[-•–*]\s+)?\**\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ ]{0,29}?)\s*\**\s*[:=]\s*\**\s*(.*)$/;

  function natureza(valor, naturezas) {
    var t = semAcento(valor), lista = naturezas && naturezas.length ? naturezas : [];
    for (var i = 0; i < lista.length; i++) if (semAcento(lista[i]) === t) return { natureza: lista[i] };
    // palavras-chave → posição na lista padrão do IPO (Ipo.NATUREZAS)
    var idx = -1;
    if (/aquat|agua|afog|rio|riacho|lago|represa|mar\b/.test(t) && /terr|mata|trilha/.test(t)) idx = 2;
    else if (/aquat|agua|afog/.test(t)) idx = 0;
    else if (/terr|mata|trilha|pessoa|desaparec/.test(t)) idx = 1;
    else if (/sarp|drone|aeronave/.test(t)) idx = 3;
    else if (/brec|estrutura|colaps|desab/.test(t)) idx = 4;
    if (idx !== -1 && lista[idx]) return { natureza: lista[idx] };
    return { natureza_outra: String(valor).trim() };
  }

  function sexo(valor) {
    var t = semAcento(valor);
    if (/^(m|masc|masculino|homem|menino|rapaz)\b/.test(t)) return 'M';
    if (/^(f|fem|feminino|mulher|menina|moca)\b/.test(t)) return 'F';
    return null;
  }

  function interpretar(texto, naturezas) {
    var op = {}, vitimas = [], atual = null, ultimo = null, reconhecidos = 0;
    function juntar(obj, chave, valor) {
      valor = String(valor || '').trim();
      if (!valor) return;
      obj[chave] = obj[chave] ? obj[chave] + (chave === 'descricao' || chave === 'observacoes' ? '\n' : ' ') + valor : valor;
    }
    function vitima() { if (!atual) { atual = {}; vitimas.push(atual); } return atual; }
    String(texto || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (linha) {
      var m = LINHA_CAMPO.exec(linha);
      var nomeCampo = m ? semAcento(m[1]) : null;
      var alvo = nomeCampo ? CAMPOS[nomeCampo] : null;
      if (alvo) {
        reconhecidos++;
        var valor = m[2].replace(/\*+\s*$/, '').trim();
        if (alvo[0] === 'nova') { atual = { }; vitimas.push(atual); juntar(atual, 'nome', valor); ultimo = [atual, 'nome']; return; }
        if (alvo[0] === 'op' || (alvo[1] === 'observacoes' && !atual)) {
          var chave = alvo[0] === 'op' ? alvo[1] : 'descricao';
          juntar(op, chave, valor); ultimo = [op, chave]; return;
        }
        var v = vitima();
        juntar(v, alvo[1], valor); ultimo = [v, alvo[1]]; return;
      }
      var t = linha.replace(/^\s*[-•–*]\s+/, '').trim();
      if (!t) return;
      // "Campo: valor" que o modelo não conhece: vai como texto para as observações da vítima (ou para a descrição)
      if (m && m[1].trim().split(/\s+/).length <= 4 && m[2].trim()) {
        if (atual) { juntar(atual, 'observacoes', t); ultimo = [atual, 'observacoes']; } else { juntar(op, 'descricao', t); ultimo = [op, 'descricao']; }
        return;
      }
      if (ultimo) juntar(ultimo[0], ultimo[1], t);
    });

    var campos = { codigo: null, endereco: null, coordenada: null, natureza: null, natureza_outra: null, solicitante_nome: null, descricao: null, vitimas: [] };
    ['codigo', 'endereco', 'coordenada', 'solicitante_nome', 'descricao'].forEach(function (k) {
      if (op[k]) campos[k] = op[k].slice(0, LIMITES[k]);
    });
    if (op.natureza) {
      var n = natureza(op.natureza, naturezas);
      campos.natureza = n.natureza || null;
      campos.natureza_outra = n.natureza_outra ? n.natureza_outra.slice(0, LIMITES.natureza_outra) : null;
    }
    campos.vitimas = vitimas.slice(0, 5).map(function (v) {
      var idade = v.idade != null ? parseInt(String(v.idade).replace(/[^\d]/g, ''), 10) : NaN;
      var s = v.sexo ? sexo(v.sexo) : null;
      var obs = v.observacoes || '';
      if (v.sexo && !s) obs = (obs ? obs + '\n' : '') + 'Sexo: ' + v.sexo;
      return {
        nome: v.nome ? v.nome.slice(0, LIMITES.nome) : null,
        idade: isFinite(idade) && idade >= 0 && idade <= 130 ? idade : null,
        sexo: s,
        origem: v.origem ? v.origem.slice(0, LIMITES.origem) : null,
        caracteristicas: v.caracteristicas ? v.caracteristicas.slice(0, LIMITES.caracteristicas) : null,
        roupas: v.roupas ? v.roupas.slice(0, LIMITES.roupas) : null,
        observacoes: obs ? obs.slice(0, LIMITES.observacoes) : null,
      };
    }).filter(function (v) { return v.nome || v.idade != null || v.caracteristicas || v.roupas || v.observacoes; })
      .map(function (v) { if (!v.nome) v.nome = 'Não identificada'; return v; });
    var faltando = ['codigo', 'endereco', 'natureza', 'solicitante_nome', 'descricao'].filter(function (k) {
      return !campos[k] && !(k === 'natureza' && campos.natureza_outra);
    });
    return { campos: campos, reconhecidos: reconhecidos, faltando: faltando };
  }

  var api = { MODELO: MODELO, interpretar: interpretar };
  raiz.TextoCaso = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
