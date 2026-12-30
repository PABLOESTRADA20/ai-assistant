'use client'

import { useState, useRef, useCallback } from 'react'

/**
 * Limpia el Markdown para que la síntesis de voz no lea asteriscos, backticks
 * ni bloques de código (los resume como "bloque de código"). Además recorta el
 * texto: leer una respuesta de 4.000 caracteres en voz alta es insufrible.
 */
function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, 'bloque de código.')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/#{1,6}\s+/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/\n{2,}/g, '. ')
    .trim()
    .slice(0, 2500)
}

/** Nombres preferidos, en orden de prioridad (comparados sin acentos ni mayúsculas). */
const VOICE_NAME_PREFERENCES = [
  'elvira',
  'alvaro',
  'dalia',
  'jorge',
  'google',
  'microsoft',
  'neural',
  'natural',
  'sabina',
  'paulina',
  'monica',
  'helena',
] as const

/** Variantes regionales preferidas, de mayor a menor prioridad. */
const LANG_PREFERENCES = ['es-MX', 'es-AR', 'es-ES', 'es-US', 'es-CO', 'es-CL', 'es-PE'] as const

/** "Álvaro" → "alvaro", "Mónica" → "monica". */
function normalizeVoiceName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/** Dentro de un grupo de voces, prefiere la variante regional y luego la primera. */
function pickByLang(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  for (const lang of LANG_PREFERENCES) {
    const found = voices.find((v) => v.lang.toLowerCase().startsWith(lang.toLowerCase()))
    if (found) return found
  }
  return voices[0] ?? null
}

/**
 * Elige la mejor voz en español disponible. `getVoices()` suele estar vacío en
 * la primera llamada (las voces cargan async), así que se consulta en cada
 * `speak`: para entonces el usuario ya interactuó y normalmente están listas.
 */
function pickSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null
  const voices = window.speechSynthesis.getVoices()
  if (!voices.length) return null
  const spanish = voices.filter((v) => /^es/i.test(v.lang))
  if (!spanish.length) return null
  for (const preferred of VOICE_NAME_PREFERENCES) {
    const byName = spanish.filter((v) => normalizeVoiceName(v.name).includes(preferred))
    if (byName.length) return pickByLang(byName)
  }
  return pickByLang(spanish)
}

export function useTTS() {
  const [speaking, setSpeaking] = useState(false)
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window

  const stop = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    setSpeaking(false)
  }, [])

  /**
   * iOS/Safari exige un gesto del usuario para arrancar la síntesis. Como la
   * respuesta llega después de un `fetch`, el gesto ya se perdió y el primer
   * audio puede quedar bloqueado. `prime()` se llama en el clic del botón de
   * voz y deja el motor "desbloqueado" para las respuestas posteriores.
   */
  const prime = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    try {
      window.speechSynthesis.resume()
      const u = new SpeechSynthesisUtterance(' ')
      u.volume = 0
      window.speechSynthesis.speak(u)
    } catch {
      /* algunos navegadores lo rechazan; no es crítico */
    }
  }, [])

  const speak = useCallback(
    async (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
      stop()
      const clean = stripMarkdown(text)
      if (!clean) return
      const utterance = new SpeechSynthesisUtterance(clean)
      const voice = pickSpanishVoice()
      if (voice) {
        utterance.voice = voice
        utterance.lang = voice.lang
      } else {
        utterance.lang = 'es-MX'
      }
      utterance.rate = 1.35
      utterance.onend = () => setSpeaking(false)
      utterance.onerror = () => setSpeaking(false)
      utteranceRef.current = utterance
      try {
        window.speechSynthesis.speak(utterance)
        setSpeaking(true)
      } catch {
        setSpeaking(false)
      }
    },
    [stop]
  )

  return { speak, stop, prime, speaking, loading: false, error: null }
}
