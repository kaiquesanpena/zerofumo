import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

const LIMITE_MENSAGENS_IA = 30
const COOLDOWN_SEGUNDOS = 10
const DURACAO_CRISE_SEGUNDOS = 180

const NIVEIS = [
  { nivel: 1, titulo: 'Despertar', minXp: 0 },
  { nivel: 2, titulo: 'Fôlego em Construção', minXp: 60 },
  { nivel: 3, titulo: 'Controle Ativo', minXp: 160 },
  { nivel: 4, titulo: 'Mente Firme', minXp: 320 },
  { nivel: 5, titulo: 'Mestre da Escolha', minXp: 550 },
]

function obterDataLocalISO() {
  const agora = new Date()
  const ano = agora.getFullYear()
  const mes = String(agora.getMonth() + 1).padStart(2, '0')
  const dia = String(agora.getDate()).padStart(2, '0')
  return `${ano}-${mes}-${dia}`
}

function diasEntreISOs(inicioISO, fimISO) {
  const [a1, m1, d1] = inicioISO.split('-').map(Number)
  const [a2, m2, d2] = fimISO.split('-').map(Number)
  const t1 = Date.UTC(a1, m1 - 1, d1)
  const t2 = Date.UTC(a2, m2 - 1, d2)
  return Math.max(0, Math.floor((t2 - t1) / 86400000))
}

function formatarTempo(segundos) {
  const min = Math.floor(segundos / 60)
  const seg = segundos % 60
  return `${String(min).padStart(2, '0')}:${String(seg).padStart(2, '0')}`
}

const parseNum = (val, fallback) => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback
  if (typeof val === 'string') {
    const limpo = Number(val.replace(',', '.').trim())
    return Number.isFinite(limpo) ? limpo : fallback
  }
  return fallback
}

const FALLBACKS_FISSURA = [
  'Não acenda agora. A vontade de fumar é só um pico rápido de química — em 3 minutos ela perde força. Puxa o ar devagar pelo nariz e solta pela boca.',
  'Segura firme e não fuma agora: vai até a pia, toma um copo de água bem gelada e muda de ambiente por dois minutos.',
  'Não ceda a esse impulso. Olha o quanto você já segurou hoje — acender agora troca um ganho real por um alívio de poucos segundos.',
  'Respira fundo e não fuma agora: esfrega as mãos, solta os ombros e foca na próxima hora.',
  'Você não precisa fumar agora. Dá alguns passos longe de onde você costuma fumar, bebe água e deixa essa onda passar.',
]

function obterJanelaSemana(registrosLista, meta, hojeISO) {
  const hojeDate = new Date()
  const diaSemana = hojeDate.getDay()
  const diffParaSegunda = diaSemana === 0 ? -6 : 1 - diaSemana

  const segunda = new Date(hojeDate)
  segunda.setDate(hojeDate.getDate() + diffParaSegunda)

  const mapaQtd = new Map(
    registrosLista.map((r) => [String(r.data).slice(0, 10), parseNum(r.quantidade, 0)])
  )

  const labels = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
  const dias = []

  for (let i = 0; i < 7; i++) {
    const d = new Date(segunda)
    d.setDate(segunda.getDate() + i)
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`

    const isFuturo = iso > hojeISO
    const isHoje = iso === hojeISO
    const temRegistro = mapaQtd.has(iso)
    const semDados = !isFuturo && !temRegistro && !isHoje
    const qtd = mapaQtd.get(iso) ?? 0
    const bateuMeta = !isFuturo && !semDados && qtd <= meta

    dias.push({
      iso,
      label: labels[i],
      qtd,
      bateuMeta,
      semDados,
      isFuturo,
      isHoje,
    })
  }

  const diasBatidos = dias.filter((d) => d.bateuMeta).length

  let sequenciaAtual = 0
  for (let i = dias.length - 1; i >= 0; i--) {
    const item = dias[i]
    if (item.isFuturo || item.semDados) continue
    if (item.bateuMeta) {
      sequenciaAtual++
    } else if (!item.isHoje) {
      break
    }
  }

  return { dias, diasBatidos, sequenciaAtual }
}

function calcularNivel(xp) {
  let atual = NIVEIS[0]
  let proximo = NIVEIS[1] || null

  for (let i = 0; i < NIVEIS.length; i++) {
    if (xp >= NIVEIS[i].minXp) {
      atual = NIVEIS[i]
      proximo = NIVEIS[i + 1] || null
    }
  }

  if (!proximo) {
    return {
      ...atual,
      xp,
      progressoPct: 100,
      xpFaltante: 0,
      proximoTitulo: 'Nível Máximo',
    }
  }

  const faixa = Math.max(1, proximo.minXp - atual.minXp)
  const dentro = Math.max(0, xp - atual.minXp)
  const progressoPct = Math.min(100, Math.round((dentro / faixa) * 100))

  return {
    ...atual,
    xp,
    progressoPct,
    xpFaltante: Math.max(0, proximo.minXp - xp),
    proximoTitulo: proximo.titulo,
  }
}

function LogoBadge({ size = 'w-8 h-8' }) {
  const [erroImg, setErroImg] = useState(false)

  if (erroImg) {
    return (
      <div
        className={`${size} rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-xs font-bold text-emerald-400 shrink-0`}
      >
        ZF
      </div>
    )
  }

  return (
    <img
      src="/icon-512.png"
      alt="Logo ZeroFumo"
      onError={() => setErroImg(true)}
      className={`${size} rounded-xl object-cover border border-zinc-800 shrink-0`}
    />
  )
}

export default function App() {
  const HOJE = obterDataLocalISO()

  const [sessao, setSessao] = useState(null)
  const [carregando, setCarregando] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [modoCadastro, setModoCadastro] = useState(false)
  const [modoRecuperacao, setModoRecuperacao] = useState(false)
  const [recuperacaoConcluida, setRecuperacaoConcluida] = useState(false)
  const [aviso, setAviso] = useState('')
  const [feedbackAcao, setFeedbackAcao] = useState('')

  const [novaSenha, setNovaSenha] = useState('')
  const [confirmarNovaSenha, setConfirmarNovaSenha] = useState('')
  const [salvandoSenha, setSalvandoSenha] = useState(false)
  const [avisoSenha, setAvisoSenha] = useState('')

  const [perfil, setPerfil] = useState({
    preco_maco: 12,
    cigarros_por_maco: 20,
    consumo_inicial: 20,
    meta_diaria: 10,
    modo_parada: 'fixa',
    reducao_semanal: 2,
    dias_ofensiva: 0,
  })
  const [registros, setRegistros] = useState([])
  const [fumadosHoje, setFumadosHoje] = useState(0)
  const [salvando, setSalvando] = useState(false)
  const [confirmarReset, setConfirmarReset] = useState(false)

  const [mostrarConfig, setMostrarConfig] = useState(false)
  const [formPerfil, setFormPerfil] = useState({
    preco_maco: '12',
    cigarros_por_maco: '20',
    consumo_inicial: '20',
    meta_diaria: '10',
    modo_parada: 'fixa',
    reducao_semanal: '2',
  })

  const [mensagemFissura, setMensagemFissura] = useState('')
  const [popupFissuraAberto, setPopupFissuraAberto] = useState(false)
  const [carregandoFissura, setCarregandoFissura] = useState(false)
  const [bancoMensagensIA, setBancoMensagensIA] = useState([])
  const [indiceRotacao, setIndiceRotacao] = useState(0)
  const [cooldownRestante, setCooldownRestante] = useState(0)
  const [tempoCrise, setTempoCrise] = useState(0)

  const [alvoNome, setAlvoNome] = useState('Meu prêmio')
  const [alvoValor, setAlvoValor] = useState(120)
  const [editandoAlvo, setEditandoAlvo] = useState(false)
  const [rascunhoAlvoNome, setRascunhoAlvoNome] = useState('Meu prêmio')
  const [rascunhoAlvoValor, setRascunhoAlvoValor] = useState('120')

  const [ondasVencidas, setOndasVencidas] = useState(0)
  const [modalConquistasAberto, setModalConquistasAberto] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSessao(data.session ?? null)
      setCarregando(false)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((evento, novaSessao) => {
      setSessao(novaSessao ?? null)
      if (evento === 'PASSWORD_RECOVERY') {
        setMostrarConfig(true)
        setAvisoSenha('Link de recuperação verificado. Defina sua nova senha abaixo.')
      }
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!sessao?.user) return
    carregarDados(sessao.user.id)

    try {
      const chaveCache = `zerofumo_mensagens_ia_${sessao.user.id}`
      const salvo = localStorage.getItem(chaveCache)
      if (salvo) {
        const lista = JSON.parse(salvo)
        if (Array.isArray(lista)) {
          setBancoMensagensIA(lista.slice(0, LIMITE_MENSAGENS_IA))
        }
      }

      const salvoGamificacao = localStorage.getItem(`zerofumo_gamificacao_${sessao.user.id}`)
      if (salvoGamificacao) {
        const parsed = JSON.parse(salvoGamificacao)
        if (parsed.alvoNome) {
          setAlvoNome(parsed.alvoNome)
          setRascunhoAlvoNome(parsed.alvoNome)
        }
        if (typeof parsed.alvoValor === 'number' && parsed.alvoValor > 0) {
          setAlvoValor(parsed.alvoValor)
          setRascunhoAlvoValor(String(parsed.alvoValor))
        }
        if (typeof parsed.ondasVencidas === 'number') {
          setOndasVencidas(parsed.ondasVencidas)
        }
      }
    } catch {
      // ignora erro de leitura do localStorage
    }
  }, [sessao])

  function salvarGamificacaoLocal(userId, dados) {
    try {
      localStorage.setItem(`zerofumo_gamificacao_${userId}`, JSON.stringify(dados))
    } catch {
      // ignora erro de armazenamento
    }
  }

  useEffect(() => {
    if (cooldownRestante <= 0) return
    const timer = setInterval(() => {
      setCooldownRestante((prev) => (prev > 1 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldownRestante])

  useEffect(() => {
    if (tempoCrise <= 0) return
    const timer = setInterval(() => {
      setTempoCrise((prev) => (prev > 1 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [tempoCrise])

  useEffect(() => {
    if (!feedbackAcao) return
    const timer = setTimeout(() => setFeedbackAcao(''), 2400)
    return () => clearTimeout(timer)
  }, [feedbackAcao])

  async function carregarHistorico(userId) {
    const { data: listaRegistros, error: erroHist } = await supabase
      .from('registros')
      .select('data, quantidade')
      .eq('user_id', userId)
      .order('data', { ascending: true })

    if (erroHist) {
      setAviso(`Erro ao ler histórico: ${erroHist.message}`)
      return
    }

    const seguros = listaRegistros ?? []
    setRegistros(seguros)
    const hojeItem = seguros.find((item) => String(item.data).slice(0, 10) === HOJE)
    setFumadosHoje(parseNum(hojeItem?.quantidade, 0))
  }

  async function carregarDados(userId) {
    setAviso('')

    let { data: perfilAtual, error: erroPerfil } = await supabase
      .from('perfis')
      .select('*')
      .eq('id', userId)
      .maybeSingle()

    if (erroPerfil) {
      setAviso(`Erro ao ler perfil: ${erroPerfil.message}`)
      return
    }

    if (!perfilAtual) {
      const novoPerfil = {
        id: userId,
        preco_maco: 12,
        cigarros_por_maco: 20,
        consumo_inicial: 20,
        meta_diaria: 10,
        modo_parada: 'fixa',
        reducao_semanal: 2,
        dias_ofensiva: 0,
      }
      const { data: inserido, error } = await supabase
        .from('perfis')
        .insert(novoPerfil)
        .select()
        .single()

      if (error) {
        setAviso(`Erro ao criar perfil: ${error.message}`)
        return
      }
      perfilAtual = inserido
    }

    setPerfil(perfilAtual)
    setFormPerfil({
      preco_maco: String(perfilAtual.preco_maco ?? 12),
      cigarros_por_maco: String(perfilAtual.cigarros_por_maco ?? 20),
      consumo_inicial: String(perfilAtual.consumo_inicial ?? 20),
      meta_diaria: String(perfilAtual.meta_diaria ?? 10),
      modo_parada: perfilAtual.modo_parada || 'fixa',
      reducao_semanal: String(perfilAtual.reducao_semanal ?? 2),
    })

    await carregarHistorico(userId)
  }

  async function autenticar(e) {
    e.preventDefault()
    setAviso('')
    setSalvando(true)

    const acao = modoCadastro
      ? supabase.auth.signUp({ email, password })
      : supabase.auth.signInWithPassword({ email, password })

    const { error } = await acao
    setSalvando(false)

    if (error) {
      setAviso(error.message)
      return
    }

    if (modoCadastro) {
      setAviso('Conta criada. Se o Supabase exigir confirmação por e-mail, verifica a caixa de entrada.')
    }
  }

  async function enviarRecuperacaoSenha(e) {
    e.preventDefault()
    if (!email.trim() || salvando) return
    setAviso('')
    setRecuperacaoConcluida(false)
    setSalvando(true)

    const redirectTo = `${window.location.origin}/`
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo })
    setSalvando(false)

    if (error) {
      setAviso(error.message)
      return
    }

    setRecuperacaoConcluida(true)
    setAviso('Enviamos um link de recuperação para o seu e-mail. Abra o link para definir a nova senha.')
  }

  async function alterarSenha(e) {
    e.preventDefault()
    if (!sessao?.user || salvandoSenha) return
    setAvisoSenha('')

    if (novaSenha.length < 6) {
      setAvisoSenha('A nova senha deve ter pelo menos 6 caracteres.')
      return
    }

    if (novaSenha !== confirmarNovaSenha) {
      setAvisoSenha('As senhas não conferem.')
      return
    }

    setSalvandoSenha(true)
    const { error } = await supabase.auth.updateUser({ password: novaSenha })
    setSalvandoSenha(false)

    if (error) {
      setAvisoSenha(`Erro ao alterar senha: ${error.message}`)
      return
    }

    setNovaSenha('')
    setConfirmarNovaSenha('')
    setAvisoSenha('Senha alterada com sucesso.')
  }

  async function alterarQuantidade(delta) {
    if (!sessao?.user || salvando) return
    const novaQtd = Math.max(0, fumadosHoje + delta)
    setSalvando(true)
    setAviso('')

    const { error } = await supabase.from('registros').upsert(
      {
        user_id: sessao.user.id,
        data: HOJE,
        quantidade: novaQtd,
      },
      { onConflict: 'user_id,data' }
    )

    if (error) {
      setSalvando(false)
      setAviso(`Erro ao guardar registo: ${error.message}`)
      return
    }

    await carregarHistorico(sessao.user.id)
    setSalvando(false)
    setFeedbackAcao(delta > 0 ? '+1 registado hoje' : '-1 corrigido')
  }

  async function guardarPerfil(e) {
    e.preventDefault()
    if (!sessao?.user || salvando) return

    const atualizado = {
      id: sessao.user.id,
      preco_maco: Math.max(0, parseNum(formPerfil.preco_maco, 12)),
      cigarros_por_maco: Math.max(1, parseNum(formPerfil.cigarros_por_maco, 20)),
      consumo_inicial: Math.max(0, parseNum(formPerfil.consumo_inicial, 20)),
      meta_diaria: Math.max(0, parseNum(formPerfil.meta_diaria, 10)),
      modo_parada: formPerfil.modo_parada === 'gradual' ? 'gradual' : 'fixa',
      reducao_semanal: Math.max(1, parseNum(formPerfil.reducao_semanal, 2)),
    }

    setSalvando(true)
    setAviso('')

    const { data, error } = await supabase
      .from('perfis')
      .upsert(atualizado, { onConflict: 'id' })
      .select()
      .single()

    setSalvando(false)

    if (error) {
      setAviso(`Erro ao guardar perfil: ${error.message}`)
      return
    }

    setPerfil(data)
    setMostrarConfig(false)
    setConfirmarReset(false)
    setFeedbackAcao('Configurações salvas')
  }

  async function reiniciarContagem() {
    if (!sessao?.user || salvando) return
    setSalvando(true)
    setAviso('')

    const { error } = await supabase
      .from('registros')
      .delete()
      .eq('user_id', sessao.user.id)

    setSalvando(false)

    if (error) {
      setAviso(`Erro ao reiniciar contagem: ${error.message}`)
      return
    }

    setRegistros([])
    setFumadosHoje(0)
    setConfirmarReset(false)
    setMostrarConfig(false)
    setFeedbackAcao('Contagem reiniciada')
  }

  async function sair() {
    await supabase.auth.signOut()
  }

  function salvarAlvo(e) {
    e.preventDefault()
    const nomeLimpo = rascunhoAlvoNome.trim() || 'Meu prêmio'
    const valorNumerico = Math.max(1, parseNum(rascunhoAlvoValor, 120))
    setAlvoNome(nomeLimpo)
    setAlvoValor(valorNumerico)
    setEditandoAlvo(false)
    setFeedbackAcao('Alvo atualizado')
    if (sessao?.user?.id) {
      salvarGamificacaoLocal(sessao.user.id, {
        alvoNome: nomeLimpo,
        alvoValor: valorNumerico,
        ondasVencidas,
      })
    }
  }

  function registrarVitoriaOnda() {
    const proximoTotal = ondasVencidas + 1
    setOndasVencidas(proximoTotal)
    setPopupFissuraAberto(false)
    setTempoCrise(0)
    setFeedbackAcao(`+1 onda vencida (${proximoTotal})`)
    if (sessao?.user?.id) {
      salvarGamificacaoLocal(sessao.user.id, {
        alvoNome,
        alvoValor,
        ondasVencidas: proximoTotal,
      })
    }
  }

  if (carregando) {
    return (
      <div className="min-h-screen w-full overflow-x-hidden bg-zinc-950 text-zinc-100 flex items-center justify-center">
        A carregar...
      </div>
    )
  }

  if (!sessao) {
    return (
      <div
        translate="no"
        className="min-h-screen w-full overflow-x-hidden bg-zinc-950 text-zinc-100 pt-20 pb-6 px-4 sm:p-6 flex flex-col items-center justify-start sm:justify-center"
      >
        <div className="w-full max-w-sm bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <LogoBadge size="w-10 h-10" />
            <div>
              <h1 className="text-xl font-bold leading-tight">ZeroFumo</h1>
              <p className="text-xs text-zinc-400">Controle diário e redução gradual</p>
            </div>
          </div>

          {modoRecuperacao ? (
            <form onSubmit={enviarRecuperacaoSenha} className="space-y-4">
              <p className="text-sm text-zinc-400">
                Digite seu e-mail para receber o link de recuperação de senha.
              </p>

              <input
                type="email"
                required
                placeholder="E-mail"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-500"
              />

              {aviso && (
                <p
                  className={`text-xs ${
                    recuperacaoConcluida ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {aviso}
                </p>
              )}

              <button
                type="submit"
                disabled={salvando}
                className="w-full rounded-xl bg-emerald-500 text-zinc-950 font-semibold py-2.5 text-sm hover:bg-emerald-400 transition"
              >
                {salvando ? 'Enviando...' : 'Enviar link de recuperação'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setModoRecuperacao(false)
                  setRecuperacaoConcluida(false)
                  setAviso('')
                }}
                className="w-full text-xs text-zinc-400 hover:text-zinc-200"
              >
                Voltar para o login
              </button>
            </form>
          ) : (
            <form onSubmit={autenticar} className="space-y-4">
              <p className="text-sm text-zinc-400">
                {modoCadastro ? 'Cria a tua conta para guardar o progresso.' : 'Entra na tua conta.'}
              </p>

              <input
                type="email"
                required
                placeholder="E-mail"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-500"
              />

              <input
                type="password"
                required
                placeholder="Senha"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-500"
              />

              {!modoCadastro && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setModoRecuperacao(true)
                      setRecuperacaoConcluida(false)
                      setAviso('')
                    }}
                    className="text-xs text-emerald-400 hover:text-emerald-300"
                  >
                    Esqueci a senha
                  </button>
                </div>
              )}

              {aviso && <p className="text-xs text-amber-400">{aviso}</p>}

              <button
                type="submit"
                disabled={salvando}
                className="w-full rounded-xl bg-emerald-500 text-zinc-950 font-semibold py-2.5 text-sm hover:bg-emerald-400 transition"
              >
                {salvando ? 'A aguardar...' : modoCadastro ? 'Criar conta' : 'Entrar'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setModoCadastro(!modoCadastro)
                  setAviso('')
                }}
                className="w-full text-xs text-zinc-400 hover:text-zinc-200"
              >
                {modoCadastro ? 'Já tenho conta — Entrar' : 'Ainda não tenho conta — Cadastrar'}
              </button>
            </form>
          )}
        </div>
      </div>
    )
  }

  const precoMaco = parseNum(perfil?.preco_maco, 12)
  const cigarrosPorMaco = Math.max(1, parseNum(perfil?.cigarros_por_maco, 20))
  const consumoInicial = parseNum(perfil?.consumo_inicial, 20)
  const metaBase = parseNum(perfil?.meta_diaria, 10)
  const modoGradual = perfil?.modo_parada === 'gradual'
  const reducaoSemanal = Math.max(1, parseNum(perfil?.reducao_semanal, 2))
  const qtdHoje = parseNum(fumadosHoje, 0)

  const primeiroRegistroISO =
    registros.length > 0 ? String(registros[0].data).slice(0, 10) : HOJE
  const semanasDecorridas = Math.floor(diasEntreISOs(primeiroRegistroISO, HOJE) / 7)
  const metaDiaria = modoGradual
    ? Math.max(0, metaBase - semanasDecorridas * reducaoSemanal)
    : metaBase

  const precoPorCigarro = precoMaco / cigarrosPorMaco
  const cigarrosPoupadosHoje = Math.max(0, consumoInicial - qtdHoje)
  const economiaHoje = (cigarrosPoupadosHoje * precoPorCigarro).toFixed(2)

  const subtituloEconomiaHoje =
    cigarrosPoupadosHoje > 0
      ? `${cigarrosPoupadosHoje} ${
          cigarrosPoupadosHoje === 1 ? 'cigarro evitado' : 'cigarros evitados'
        } hoje`
      : qtdHoje === consumoInicial
      ? 'Igual ao consumo anterior'
      : 'Acima do consumo anterior'

  const excedeuMeta = qtdHoje > metaDiaria
  const cigarrosExtrapoladosHoje = Math.max(0, qtdHoje - metaDiaria)
  const valorExtrapoladoHoje = (cigarrosExtrapoladosHoje * precoPorCigarro).toFixed(2)
  const restantesHoje = Math.max(0, metaDiaria - qtdHoje)
  const percentualMeta =
    metaDiaria > 0 ? Math.min(100, Math.round((qtdHoje / metaDiaria) * 100)) : qtdHoje > 0 ? 100 : 0

  const totalCigarrosAcumulados = registros.reduce(
    (acc, item) => acc + parseNum(item.quantidade, 0),
    0
  )
  const gastoAcumulado = (totalCigarrosAcumulados * precoPorCigarro).toFixed(2)

  const totalCigarrosPoupadosAcumulados = registros.reduce(
    (acc, item) => acc + Math.max(0, consumoInicial - parseNum(item.quantidade, 0)),
    0
  )
  const economiaAcumuladaNum = totalCigarrosPoupadosAcumulados * precoPorCigarro
  const economiaAcumulada = economiaAcumuladaNum.toFixed(2)

  const semana = obterJanelaSemana(registros, metaDiaria, HOJE)

  const ultimos30 = registros.slice(-30)
  const diasRegistradosCount = ultimos30.length
  const mediaDiaria30 =
    diasRegistradosCount > 0
      ? (
          ultimos30.reduce((acc, r) => acc + parseNum(r.quantidade, 0), 0) /
          diasRegistradosCount
        ).toFixed(1)
      : '0.0'
  const diasNaMeta30 = ultimos30.filter(
    (r) => parseNum(r.quantidade, 0) <= metaDiaria
  ).length
  const melhorDia30 =
    diasRegistradosCount > 0
      ? Math.min(...ultimos30.map((r) => parseNum(r.quantidade, 0)))
      : 0

  const xpTotal =
    totalCigarrosPoupadosAcumulados * 6 +
    semana.diasBatidos * 20 +
    ondasVencidas * 15 +
    (qtdHoje <= metaDiaria && diasRegistradosCount > 0 ? 15 : 0)
  const statusNivel = calcularNivel(xpTotal)

  const progressoAlvoPct = Math.min(
    100,
    Math.max(0, Math.round((economiaAcumuladaNum / Math.max(1, alvoValor)) * 100))
  )
  const faltaParaAlvo = Math.max(0, alvoValor - economiaAcumuladaNum).toFixed(2)

  const conquistas = [
    {
      id: 'primeiro-passo',
      titulo: 'Primeiro Passo',
      desc: 'Registrou seu primeiro dia de acompanhamento',
      desbloqueada: diasRegistradosCount >= 1,
    },
    {
      id: 'dia-na-meta',
      titulo: 'Dia na Meta',
      desc: 'Encaixou pelo menos 1 dia dentro da meta diária',
      desbloqueada: diasNaMeta30 >= 1,
    },
    {
      id: 'onda-domada',
      titulo: 'Onda Domada',
      desc: 'Venceu pelo menos 1 vontade de fumar no pop-up',
      desbloqueada: ondasVencidas >= 1,
    },
    {
      id: 'tres-dias-seguidos',
      titulo: 'Ritmo Firme',
      desc: 'Alcançou 3 dias seguidos dentro da meta na semana',
      desbloqueada: semana.sequenciaAtual >= 3,
    },
    {
      id: 'economia-50',
      titulo: 'Cofre Aquecendo',
      desc: 'Acumulou R$ 50,00 ou mais de economia estimada',
      desbloqueada: economiaAcumuladaNum >= 50,
    },
    {
      id: 'alvo-batido',
      titulo: 'Alvo Conquistado',
      desc: `Atingiu 100% do seu alvo (${alvoNome})`,
      desbloqueada: progressoAlvoPct >= 100,
    },
  ]

  const conquistasDesbloqueadasCount = conquistas.filter((c) => c.desbloqueada).length

  async function pedirApoioFissura() {
    if (carregandoFissura || cooldownRestante > 0) return
    setAviso('')
    setCooldownRestante(COOLDOWN_SEGUNDOS)

    if (bancoMensagensIA.length >= LIMITE_MENSAGENS_IA) {
      const proximaIdx = indiceRotacao % bancoMensagensIA.length
      setMensagemFissura(bancoMensagensIA[proximaIdx])
      setIndiceRotacao(proximaIdx + 1)
      setPopupFissuraAberto(true)
      return
    }

    setCarregandoFissura(true)

    const restantesParaMeta = Math.max(0, metaDiaria - qtdHoje)
    const passouDaMeta = Math.max(0, qtdHoje - metaDiaria)

    const { data, error } = await supabase.functions.invoke('fissura-ia', {
      body: {
        economia: economiaHoje,
        economiaHoje,
        economiaAcumulada,
        meta: metaDiaria,
        fumadosHoje: qtdHoje,
        restantesParaMeta,
        passouDaMeta,
        sequenciaSemana: semana.sequenciaAtual,
        ultimasMensagens: bancoMensagensIA.slice(-5),
        variacaoSeed: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      },
    })

    setCarregandoFissura(false)

    const textoIA = data?.mensagem?.trim()

    if (!error && textoIA) {
      setMensagemFissura(textoIA)
      setPopupFissuraAberto(true)
      if (!bancoMensagensIA.includes(textoIA)) {
        const atualizadas = [...bancoMensagensIA, textoIA].slice(0, LIMITE_MENSAGENS_IA)
        setBancoMensagensIA(atualizadas)
        try {
          localStorage.setItem(
            `zerofumo_mensagens_ia_${sessao.user.id}`,
            JSON.stringify(atualizadas)
          )
        } catch {
          // ignora erro de armazenamento
        }
      }
      return
    }

    const pool = bancoMensagensIA.length > 0 ? bancoMensagensIA : FALLBACKS_FISSURA
    const disponiveis = pool.filter((m) => m !== mensagemFissura)
    const listaEscolha = disponiveis.length > 0 ? disponiveis : pool
    const textoFallback = listaEscolha[Math.floor(Math.random() * listaEscolha.length)]
    setMensagemFissura(textoFallback)
    setPopupFissuraAberto(true)
  }

  return (
    <div
      translate="no"
      className="min-h-screen w-full overflow-x-hidden bg-zinc-950 text-zinc-100 pt-20 pb-8 px-4 sm:p-6 flex flex-col items-center justify-start sm:justify-center"
    >
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <LogoBadge size="w-9 h-9" />
            <div>
              <h1 className="text-xl font-bold leading-tight">ZeroFumo</h1>
              <p className="text-xs text-zinc-400">
                {mostrarConfig ? 'Configurações do perfil' : `Hoje: ${HOJE}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {feedbackAcao && !mostrarConfig && (
              <span className="text-[11px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2 py-1 rounded-lg">
                {feedbackAcao}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setMostrarConfig(!mostrarConfig)
                setConfirmarReset(false)
                setAvisoSenha('')
              }}
              className="text-xs text-zinc-300 hover:text-white border border-zinc-800 px-3 py-1.5 rounded-lg"
            >
              {mostrarConfig ? 'Voltar' : 'Perfil'}
            </button>
            <button
              type="button"
              onClick={sair}
              className="text-xs text-zinc-400 hover:text-zinc-200 border border-zinc-800 px-3 py-1.5 rounded-lg"
            >
              Sair
            </button>
          </div>
        </div>

        {mostrarConfig ? (
          <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 space-y-5">
            <form onSubmit={guardarPerfil} className="space-y-3">
              <p className="text-xs font-semibold text-zinc-300">Configurar base e meta</p>

              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-zinc-400 space-y-1">
                  <span>Preço do maço (R$)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formPerfil.preco_maco}
                    onChange={(e) => setFormPerfil({ ...formPerfil, preco_maco: e.target.value })}
                    className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-sm text-zinc-100"
                  />
                </label>

                <label className="text-xs text-zinc-400 space-y-1">
                  <span>Cigarros por maço</span>
                  <input
                    type="number"
                    min="1"
                    value={formPerfil.cigarros_por_maco}
                    onChange={(e) =>
                      setFormPerfil({ ...formPerfil, cigarros_por_maco: e.target.value })
                    }
                    className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-sm text-zinc-100"
                  />
                </label>

                <label className="text-xs text-zinc-400 space-y-1">
                  <span>Consumo anterior/dia</span>
                  <input
                    type="number"
                    min="0"
                    value={formPerfil.consumo_inicial}
                    onChange={(e) =>
                      setFormPerfil({ ...formPerfil, consumo_inicial: e.target.value })
                    }
                    className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-sm text-zinc-100"
                  />
                </label>

                <label className="text-xs text-zinc-400 space-y-1">
                  <span>Meta diária inicial</span>
                  <input
                    type="number"
                    min="0"
                    value={formPerfil.meta_diaria}
                    onChange={(e) => setFormPerfil({ ...formPerfil, meta_diaria: e.target.value })}
                    className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-sm text-zinc-100"
                  />
                </label>

                <label className="text-xs text-zinc-400 space-y-1">
                  <span>Modo da meta</span>
                  <select
                    value={formPerfil.modo_parada}
                    onChange={(e) => setFormPerfil({ ...formPerfil, modo_parada: e.target.value })}
                    className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-sm text-zinc-100"
                  >
                    <option value="fixa">Meta fixa</option>
                    <option value="gradual">Redução gradual</option>
                  </select>
                </label>

                {formPerfil.modo_parada === 'gradual' && (
                  <label className="text-xs text-zinc-400 space-y-1">
                    <span>Reduzir por semana</span>
                    <input
                      type="number"
                      min="1"
                      value={formPerfil.reducao_semanal}
                      onChange={(e) =>
                        setFormPerfil({ ...formPerfil, reducao_semanal: e.target.value })
                      }
                      className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-sm text-zinc-100"
                    />
                  </label>
                )}
              </div>

              <button
                type="submit"
                disabled={salvando}
                className="w-full rounded-xl bg-zinc-100 text-zinc-950 font-semibold py-2 text-xs hover:bg-white transition"
              >
                {salvando ? 'A guardar...' : 'Guardar configuração'}
              </button>
            </form>

            <form onSubmit={alterarSenha} className="border-t border-zinc-800 pt-4 space-y-3">
              <p className="text-xs font-semibold text-zinc-300">Alterar senha</p>

              <div className="space-y-2.5">
                <input
                  type="password"
                  placeholder="Nova senha (mín. 6 caracteres)"
                  value={novaSenha}
                  onChange={(e) => setNovaSenha(e.target.value)}
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-base sm:text-sm text-zinc-100 outline-none focus:border-emerald-500"
                />

                <input
                  type="password"
                  placeholder="Confirmar nova senha"
                  value={confirmarNovaSenha}
                  onChange={(e) => setConfirmarNovaSenha(e.target.value)}
                  className="w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-2 text-base sm:text-sm text-zinc-100 outline-none focus:border-emerald-500"
                />
              </div>

              {avisoSenha && (
                <p
                  className={`text-xs ${
                    avisoSenha.toLowerCase().includes('sucesso') ||
                    avisoSenha.toLowerCase().includes('verificado')
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {avisoSenha}
                </p>
              )}

              <button
                type="submit"
                disabled={salvandoSenha}
                className="w-full rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 py-2 text-xs font-semibold transition"
              >
                {salvandoSenha ? 'Salvando senha...' : 'Alterar senha'}
              </button>
            </form>

            <div className="border-t border-zinc-800 pt-3 space-y-2">
              {!confirmarReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmarReset(true)}
                  disabled={salvando}
                  className="w-full rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20 py-2 text-xs font-semibold transition"
                >
                  Reiniciar contagem
                </button>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-rose-300">
                    Isso apaga todos os registos diários e zera o acumulado. Confirma?
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmarReset(false)}
                      className="flex-1 rounded-lg bg-zinc-800 py-1.5 text-xs text-zinc-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={reiniciarContagem}
                      disabled={salvando}
                      className="flex-1 rounded-lg bg-rose-500 py-1.5 text-xs font-semibold text-zinc-950"
                    >
                      Sim, zerar tudo
                    </button>
                  </div>
                </div>
              )}
            </div>

            <p className="text-[11px] text-zinc-500 text-center pt-2 border-t border-zinc-800/70">
              Desenvolvido por Kaique Santana Pena
            </p>
          </div>
        ) : (
          <>
            <div className="bg-zinc-950/90 border border-zinc-800 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                    Nível {statusNivel.nivel} · {statusNivel.titulo}
                  </p>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {statusNivel.xpFaltante > 0
                      ? `${statusNivel.xpFaltante} XP para ${statusNivel.proximoTitulo}`
                      : 'Nível máximo alcançado'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setModalConquistasAberto(true)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 transition shrink-0"
                >
                  Medalhas {conquistasDesbloqueadasCount}/{conquistas.length}
                </button>
              </div>

              <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-400 transition-all duration-300"
                  style={{ width: `${statusNivel.progressoPct}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4">
                <p className="text-xs text-zinc-400">Fumados hoje</p>
                <p
                  className={`text-3xl font-bold mt-1 ${
                    excedeuMeta ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {qtdHoje}
                </p>
                <p className="text-xs text-zinc-500 mt-1">
                  Meta: {metaDiaria}
                  {modoGradual ? ` (-${reducaoSemanal}/sem)` : ''}
                </p>
              </div>

              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4">
                <p className="text-xs text-zinc-400">Economia estimada hoje</p>
                <p className="text-3xl font-bold mt-1 text-emerald-400">R$ {economiaHoje}</p>
                <p className="text-xs text-zinc-500 mt-1">{subtituloEconomiaHoje}</p>
              </div>
            </div>

            <div className="bg-zinc-950/90 border border-zinc-800 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-300">
                  {excedeuMeta
                    ? `Excedeu a meta em ${cigarrosExtrapoladosHoje}`
                    : `${restantesHoje} ${
                        restantesHoje === 1 ? 'cigarro restante' : 'cigarros restantes'
                      } na meta`}
                </span>
                <span className="text-zinc-500">{percentualMeta}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    excedeuMeta
                      ? 'bg-rose-500'
                      : percentualMeta >= 80
                      ? 'bg-amber-400'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${percentualMeta}%` }}
                />
              </div>
            </div>

            {excedeuMeta && (
              <div className="bg-rose-950/40 border border-rose-500/40 rounded-xl p-3.5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-rose-300">Meta extrapolada hoje</p>
                  <p className="text-xs text-rose-200/80">
                    +{cigarrosExtrapoladosHoje} cigarros acima da meta
                  </p>
                </div>
                <p className="text-lg font-bold text-rose-400">R$ {valorExtrapoladoHoje}</p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3.5">
                <p className="text-xs text-zinc-400">Economia acumulada</p>
                <p className="text-xl font-bold mt-1 text-emerald-400">R$ {economiaAcumulada}</p>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {totalCigarrosPoupadosAcumulados} poupados desde o início
                </p>
              </div>

              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3.5">
                <p className="text-xs text-zinc-400">Gasto acumulado</p>
                <p className="text-xl font-bold mt-1 text-amber-300">R$ {gastoAcumulado}</p>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {totalCigarrosAcumulados} fumados desde o início
                </p>
              </div>
            </div>

            <div className="bg-zinc-950/90 border border-zinc-800 rounded-xl p-3.5 space-y-2">
              {editandoAlvo ? (
                <form onSubmit={salvarAlvo} className="space-y-2.5">
                  <p className="text-xs font-semibold text-zinc-300">Definir alvo da economia</p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={rascunhoAlvoNome}
                      onChange={(e) => setRascunhoAlvoNome(e.target.value)}
                      placeholder="Ex.: Fone novo"
                      className="rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100"
                    />
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={rascunhoAlvoValor}
                      onChange={(e) => setRascunhoAlvoValor(e.target.value)}
                      placeholder="Valor R$"
                      className="rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-base sm:text-xs text-zinc-100"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setEditandoAlvo(false)}
                      className="flex-1 rounded-lg bg-zinc-800 py-1.5 text-xs text-zinc-300"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="flex-1 rounded-lg bg-emerald-500 py-1.5 text-xs font-semibold text-zinc-950"
                    >
                      Salvar alvo
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-zinc-200">
                        Alvo: {alvoNome} (R$ {alvoValor.toFixed(2)})
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {progressoAlvoPct >= 100
                          ? 'Alvo alcançado com sua economia.'
                          : `Faltam R$ ${faltaParaAlvo} na economia acumulada`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRascunhoAlvoNome(alvoNome)
                        setRascunhoAlvoValor(String(alvoValor))
                        setEditandoAlvo(true)
                      }}
                      className="text-[11px] text-emerald-400 hover:text-emerald-300 shrink-0"
                    >
                      Ajustar
                    </button>
                  </div>
                  <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-all duration-300"
                      style={{ width: `${progressoAlvoPct}%` }}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="space-y-3 pt-1">
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => alterarQuantidade(-1)}
                  disabled={salvando || qtdHoje === 0}
                  className="flex-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 active:scale-[0.99] disabled:opacity-40 py-3.5 font-semibold text-sm transition"
                >
                  -1 Corrigir
                </button>

                <button
                  type="button"
                  onClick={() => alterarQuantidade(1)}
                  disabled={salvando}
                  className="flex-1 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-zinc-950 py-3.5 font-semibold text-sm transition"
                >
                  +1 Registar
                </button>
              </div>

              <button
                type="button"
                onClick={pedirApoioFissura}
                disabled={carregandoFissura || cooldownRestante > 0}
                className="w-full rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed py-3 text-sm font-semibold transition"
              >
                {carregandoFissura
                  ? 'A chamar apoio...'
                  : cooldownRestante > 0
                  ? `Aguarde ${cooldownRestante}s...`
                  : 'Estou com vontade de fumar'}
              </button>
            </div>

            <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-zinc-300">Super sequência da semana</p>
                  <p className="text-xs text-zinc-500">
                    {semana.diasBatidos} {semana.diasBatidos === 1 ? 'dia' : 'dias'} dentro da meta (
                    {metaDiaria}/dia)
                  </p>
                </div>
                <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  {semana.sequenciaAtual}d seguidos
                </span>
              </div>

              <div className="grid grid-cols-7 gap-1.5 text-center">
                {semana.dias.map((d) => (
                  <div
                    key={d.iso}
                    className={`rounded-lg py-2 px-1 border text-xs ${
                      d.isFuturo || d.semDados
                        ? 'bg-zinc-900/40 border-zinc-800/60 text-zinc-600'
                        : d.bateuMeta
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                    } ${d.isHoje ? 'ring-1 ring-zinc-300' : ''}`}
                  >
                    <div className="text-[10px] font-medium">{d.label}</div>
                    <div className="font-bold mt-0.5">{d.isFuturo || d.semDados ? '—' : d.qtd}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-zinc-950/70 border border-zinc-800/80 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-zinc-300">Evolução (últimos 30 dias)</p>
                <span className="text-[11px] text-zinc-500">
                  {diasRegistradosCount}{' '}
                  {diasRegistradosCount === 1 ? 'dia registado' : 'dias registados'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/80 p-2">
                  <p className="text-[11px] text-zinc-400">Média/dia</p>
                  <p className="text-sm font-bold text-zinc-100 mt-0.5">{mediaDiaria30}</p>
                </div>
                <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/80 p-2">
                  <p className="text-[11px] text-zinc-400">Na meta</p>
                  <p className="text-sm font-bold text-emerald-400 mt-0.5">
                    {diasNaMeta30}/{diasRegistradosCount}
                  </p>
                </div>
                <div className="rounded-lg bg-zinc-900/70 border border-zinc-800/80 p-2">
                  <p className="text-[11px] text-zinc-400">Melhor dia</p>
                  <p className="text-sm font-bold text-emerald-300 mt-0.5">{melhorDia30}</p>
                </div>
              </div>
            </div>
          </>
        )}

        {aviso && <p className="text-xs text-amber-400">{aviso}</p>}
      </div>

      {modalConquistasAberto && (
        <div
          onClick={() => setModalConquistasAberto(false)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-4 shadow-2xl max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-zinc-100">Medalhas e Marcos</h2>
                <p className="text-xs text-zinc-400">
                  {conquistasDesbloqueadasCount} de {conquistas.length} desbloqueadas ·{' '}
                  {ondasVencidas} {ondasVencidas === 1 ? 'onda vencida' : 'ondas vencidas'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalConquistasAberto(false)}
                className="text-xs text-zinc-400 hover:text-zinc-200 px-2.5 py-1 rounded-lg border border-zinc-800"
              >
                Fechar
              </button>
            </div>

            <div className="space-y-2.5">
              {conquistas.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-xl p-3 border ${
                    c.desbloqueada
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-zinc-100'
                      : 'bg-zinc-950/70 border-zinc-800/80 text-zinc-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold">{c.titulo}</p>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        c.desbloqueada
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-zinc-900 text-zinc-500'
                      }`}
                    >
                      {c.desbloqueada ? 'Conquistada' : 'Bloqueada'}
                    </span>
                  </div>
                  <p className="text-xs mt-1 opacity-90">{c.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {popupFissuraAberto && mensagemFissura && (
        <div
          onClick={() => {
            setPopupFissuraAberto(false)
            setTempoCrise(0)
          }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-zinc-900 border border-amber-500/40 rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <div className="space-y-1">
              <span className="inline-block text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                Não fume agora
              </span>
              <h2 className="text-lg font-bold text-zinc-100">A vontade vai passar</h2>
            </div>

            <p className="text-sm text-zinc-200 leading-relaxed bg-zinc-950 border border-zinc-800 rounded-xl p-4">
              {mensagemFissura}
            </p>

            <div className="bg-zinc-950/80 border border-zinc-800 rounded-xl p-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-zinc-300">Respiro de 3 minutos</p>
                <p className="text-[11px] text-zinc-500">Segure até o pico baixar</p>
              </div>
              {tempoCrise > 0 ? (
                <span className="text-sm font-mono font-bold text-amber-300 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30">
                  {formatarTempo(tempoCrise)}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setTempoCrise(DURACAO_CRISE_SEGUNDOS)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
                >
                  Iniciar 3:00
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={registrarVitoriaOnda}
                className="flex-1 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold py-2.5 text-sm transition"
              >
                Resisti a essa onda
              </button>

              <button
                type="button"
                onClick={() => {
                  setPopupFissuraAberto(false)
                  setTempoCrise(0)
                }}
                className="rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold px-4 py-2.5 text-sm transition"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}