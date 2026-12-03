import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createClient } from '@supabase/supabase-js';
import {
  type Estacion,
  type SalidaCabecera,
  type EstadoWeb,
  type RutaFavorita,
  leerCache,
  guardarCache,
  cacheKeyEstaciones,
  cacheKeyEstado,
  cacheKeySalidas,
  leerFavoritos,
  guardarFavoritos,
  leerEstacionInicial,
  guardarEstacionesSeleccionadas,
} from './storage';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

interface ProximoServicio {
  horaPasoOrigen: string;
  horaLlegadaDestino: string;
  minutosFaltantes: number;
  minutoPasoTotal: number;
  tiempoViaje: number;
  retrasado: boolean;
  nota: string | null;
  minSalidaCabecera?: number;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const ESTADO_INICIAL: EstadoWeb = {
  estadoNormal: true,
  minutosRetraso: 0,
  mensaje: 'Servicio operando con normalidad',
};

function obtenerDiaOperacionActual(): 'HABILES' | 'SABADOS' | 'DOMINGOS' {
  const dia = new Date().getDay();
  if (dia === 0) return 'DOMINGOS';
  if (dia === 6) return 'SABADOS';
  return 'HABILES';
}

function formatearHoraCorta(timestamp: number | null): string {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatearHoraMin(totalMin: number): string {
  const horas = Math.floor((totalMin / 60) % 24).toString().padStart(2, '0');
  const mins = (totalMin % 60).toString().padStart(2, '0');
  return `${horas}:${mins}`;
}

export default function AppTrenUrquiza() {
  const [estaciones, setEstaciones] = useState<Estacion[]>(
    () => leerCache<Estacion[]>(cacheKeyEstaciones())?.data ?? []
  );
  const [origenId, setOrigenId] = useState<number>(() => leerEstacionInicial('origen', 23));
  const [destinoId, setDestinoId] = useState<number>(() => leerEstacionInicial('destino', 1));
  const [diaOperacion, setDiaOperacion] = useState<string>(obtenerDiaOperacionActual);
  const cambioManualDiaRef = useRef<boolean>(false);

  const [salidasState, setSalidasState] = useState<{ key: string; data: SalidaCabecera[] } | null>(null);
  const [errorCarga, setErrorCarga] = useState<boolean>(false);
  const [horaFranja, setHoraFranja] = useState<string>('');

  const [estadoWeb, setEstadoWeb] = useState<EstadoWeb>(
    () => leerCache<EstadoWeb>(cacheKeyEstado())?.data ?? ESTADO_INICIAL
  );
  const [ultimaActualizacion, setUltimaActualizacion] = useState<number | null>(
    () => leerCache<EstadoWeb>(cacheKeyEstado())?.updatedAt ?? null
  );
  const [actualizandoEstado, setActualizandoEstado] = useState<boolean>(false);

  const [isOffline, setIsOffline] = useState<boolean>(() => !navigator.onLine);
  const [usandoCacheOffline, setUsandoCacheOffline] = useState<boolean>(false);

  const [favoritos, setFavoritos] = useState<RutaFavorita[]>(leerFavoritos);
  const [copiadoLink, setCopiadoLink] = useState<boolean>(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const [ahora, setAhora] = useState<Date>(() => new Date());

  useEffect(() => {
    const interval = setInterval(() => {
      setAhora(new Date());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  useEffect(() => {
    guardarEstacionesSeleccionadas(origenId, destinoId);
    const url = new URL(window.location.href);
    url.searchParams.set('origen', String(origenId));
    url.searchParams.set('destino', String(destinoId));
    window.history.replaceState(null, '', url.toString());
  }, [origenId, destinoId]);

  const estacionOrigen = estaciones.find(e => e.id === origenId);
  const estacionDestino = estaciones.find(e => e.id === destinoId);

  const sentidoActual: 'Lemos' | 'Lacroze' =
    estacionOrigen && estacionDestino && estacionOrigen.orden < estacionDestino.orden
      ? 'Lemos'
      : 'Lacroze';

  const invertirRecorrido = () => {
    setOrigenId(destinoId);
    setDestinoId(origenId);
  };

  const cargarEstadoServicio = useCallback(async (manual = false) => {
    if (manual) setActualizandoEstado(true);
    try {
      const { data: dbEstado, error } = await supabase
        .from('estado_urquiza')
        .select('*')
        .eq('id', 1)
        .single();

      if (error || !dbEstado) throw error || new Error('Sin datos');

      const record = dbEstado as Record<string, unknown>;
      const nuevoEstado: EstadoWeb = {
        estadoNormal: Boolean(record.estado_normal),
        minutosRetraso: Number(record.minutos_retraso) || 0,
        mensaje: String(record.mensaje || 'Servicio operando con normalidad'),
        esFeriado: Boolean(record.es_feriado),
      };

      setEstadoWeb(nuevoEstado);
      const ts = guardarCache(cacheKeyEstado(), nuevoEstado);
      setUltimaActualizacion(ts);
      setUsandoCacheOffline(false);

      if (nuevoEstado.esFeriado && !cambioManualDiaRef.current) {
        setDiaOperacion('DOMINGOS');
      }
    } catch {
      const cached = leerCache<EstadoWeb>(cacheKeyEstado());
      if (cached) {
        setEstadoWeb(cached.data);
        setUltimaActualizacion(cached.updatedAt);
        setUsandoCacheOffline(true);
      }
    } finally {
      if (manual) setActualizandoEstado(false);
    }
  }, []);

  const cargarEstaciones = useCallback(async () => {
    try {
      const { data: estData, error } = await supabase
        .from('estaciones_urquiza')
        .select('*')
        .order('orden', { ascending: true });

      if (error || !estData) throw error || new Error('Sin estaciones');

      setErrorCarga(false);
      setEstaciones(estData);
      guardarCache(cacheKeyEstaciones(), estData);
      setUsandoCacheOffline(false);
    } catch {
      const cached = leerCache<Estacion[]>(cacheKeyEstaciones());
      if (cached && cached.data.length > 0) {
        setEstaciones(cached.data);
        setUsandoCacheOffline(true);
      } else {
        setErrorCarga(true);
      }
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void cargarEstaciones();
      void cargarEstadoServicio(false);
    }, 0);
    return () => clearTimeout(id);
  }, [cargarEstaciones, cargarEstadoServicio]);

  // Refresco automático del estado cada 60s y al volver a la pestaña
  useEffect(() => {
    const timer = setInterval(() => {
      if (navigator.onLine) void cargarEstadoServicio(false);
    }, 60000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void cargarEstadoServicio(false);
      }
    };
    const onReconnect = () => {
      void cargarEstadoServicio(false);
      if (estaciones.length === 0) void cargarEstaciones();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onReconnect);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onReconnect);
    };
  }, [cargarEstadoServicio, cargarEstaciones, estaciones.length]);

  const salidasKey = cacheKeySalidas(sentidoActual, diaOperacion);

  useEffect(() => {
    if (estaciones.length === 0) return;
    let cancelado = false;

    async function cargarSalidas() {
      try {
        const { data, error } = await supabase
          .from('salidas_cabecera')
          .select('*')
          .eq('sentido', sentidoActual)
          .eq('dias_operacion', diaOperacion)
          .order('hora_salida', { ascending: true });

        if (cancelado) return;
        if (error || !data) throw error || new Error('Sin salidas');

        setSalidasState({ key: salidasKey, data });
        guardarCache(salidasKey, data);
        setUsandoCacheOffline(false);
      } catch {
        if (cancelado) return;
        const cached = leerCache<SalidaCabecera[]>(salidasKey);
        if (cached) {
          setSalidasState({ key: salidasKey, data: cached.data });
          setUsandoCacheOffline(true);
        } else {
          setSalidasState({ key: salidasKey, data: [] });
        }
      }
    }

    void cargarSalidas();

    return () => {
      cancelado = true;
    };
  }, [sentidoActual, diaOperacion, salidasKey, estaciones.length]);

  const salidasActivas = useMemo<SalidaCabecera[] | null>(() => {
    if (salidasState?.key === salidasKey) return salidasState.data;
    return leerCache<SalidaCabecera[]>(salidasKey)?.data ?? null;
  }, [salidasState, salidasKey]);

  const cargando = estaciones.length === 0 ? !errorCarga : salidasActivas === null;

  const minActuales = ahora.getHours() * 60 + ahora.getMinutes();
  const horaActualStr = ahora.toLocaleTimeString();

  const proximosTrenes = useMemo<ProximoServicio[]>(() => {
    if (!estacionOrigen || !estacionDestino || estacionOrigen.id === estacionDestino.id || !salidasActivas) {
      return [];
    }

    const demoraTotal = estadoWeb.minutosRetraso;
    const estaRetrasado = !estadoWeb.estadoNormal || demoraTotal > 3;

    const offsetOrigen =
      sentidoActual === 'Lemos' ? estacionOrigen.min_desde_lacroze : estacionOrigen.min_desde_lemos;
    const offsetDestino =
      sentidoActual === 'Lemos' ? estacionDestino.min_desde_lacroze : estacionDestino.min_desde_lemos;
    const tiempoViaje = Math.abs(offsetDestino - offsetOrigen);

    const todosCalculados: ProximoServicio[] = salidasActivas.map(s => {
      const [h, m] = s.hora_salida.split(':').map(Number);
      const minSalidaCabecera = h * 60 + m;
      const minPasoOrigen = minSalidaCabecera + offsetOrigen + demoraTotal;
      const minLlegadaDestino = minSalidaCabecera + offsetDestino + demoraTotal;

      return {
        horaPasoOrigen: formatearHoraMin(minPasoOrigen),
        horaLlegadaDestino: formatearHoraMin(minLlegadaDestino),
        minutosFaltantes: minPasoOrigen - minActuales,
        minutoPasoTotal: minPasoOrigen,
        tiempoViaje,
        retrasado: estaRetrasado,
        nota: s.nota,
        minSalidaCabecera,
      };
    });

    if (horaFranja !== '') {
      const horaInicioMinutos = Number(horaFranja) * 60;
      const horaFinMinutos = horaInicioMinutos + 59;

      return todosCalculados
        .filter(item => item.minutoPasoTotal >= horaInicioMinutos && item.minutoPasoTotal <= horaFinMinutos)
        .sort((a, b) => a.minutoPasoTotal - b.minutoPasoTotal);
    }

    return todosCalculados
      .filter(item => item.minutosFaltantes >= 0)
      .sort((a, b) => a.minutosFaltantes - b.minutosFaltantes)
      .slice(0, 4);
  }, [salidasActivas, estacionOrigen, estacionDestino, sentidoActual, estadoWeb, horaFranja, minActuales]);

  const rutaActualEsFavorita = favoritos.some(
    f => f.origenId === origenId && f.destinoId === destinoId
  );

  const toggleFavorito = () => {
    if (!estacionOrigen || !estacionDestino || origenId === destinoId) return;
    let nuevos: RutaFavorita[];
    if (rutaActualEsFavorita) {
      nuevos = favoritos.filter(f => !(f.origenId === origenId && f.destinoId === destinoId));
    } else {
      const nuevo: RutaFavorita = {
        origenId,
        destinoId,
        nombreOrigen: estacionOrigen.nombre,
        nombreDestino: estacionDestino.nombre,
      };
      nuevos = [nuevo, ...favoritos].slice(0, 4);
    }
    setFavoritos(nuevos);
    guardarFavoritos(nuevos);
  };

  const eliminarFavorito = (orig: number, dest: number) => {
    const nuevos = favoritos.filter(f => !(f.origenId === orig && f.destinoId === dest));
    setFavoritos(nuevos);
    guardarFavoritos(nuevos);
  };

  const instalarPWA = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') setInstallPrompt(null);
  };

  const compartirRuta = async () => {
    const url = window.location.href;
    const texto =
      estacionOrigen && estacionDestino
        ? `Tren Urquiza: ${estacionOrigen.nombre} ➔ ${estacionDestino.nombre}`
        : 'Horarios Tren Urquiza';
    if (navigator.share) {
      try {
        await navigator.share({ title: texto, url });
        return;
      } catch {
        // Usuario canceló o no disponible, probar portapapeles
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopiadoLink(true);
      setTimeout(() => setCopiadoLink(false), 2000);
    } catch {
      // Ignorar si el navegador bloquea el portapapeles
    }
  };

  const alertaRetraso = !estadoWeb.estadoNormal || estadoWeb.minutosRetraso > 3;
  const esDiaHabilCalendario = obtenerDiaOperacionActual() === 'HABILES';

  const horasDisponibles = Array.from({ length: 24 }, (_, i) => {
    const h = i.toString().padStart(2, '0');
    return { valor: h, etiqueta: `${h}:00 a ${h}:59 hs` };
  });

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#0f172a',
      color: '#f8fafc',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'flex-start',
      padding: '14px',
      position: 'relative'
    }}>
      <div style={{
        width: '100%',
        maxWidth: '520px',
        backgroundColor: '#1e293b',
        borderRadius: '16px',
        boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
        border: '3px solid #eab308',
        overflow: 'hidden'
      }}>

        {/* Franja superior tricolor estilo frente del tren */}
        <div style={{
          height: '10px',
          background: 'repeating-linear-gradient(45deg, #dc2626, #dc2626 15px, #ffffff 15px, #ffffff 30px)'
        }}></div>

        {/* Encabezado amarillo ferroviario con Reloj en vivo */}
        <div style={{
          backgroundColor: '#eab308',
          color: '#0f172a',
          padding: '16px 20px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '10px',
          borderBottom: '4px solid #0f172a'
        }}>
          <div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ backgroundColor: '#0f172a', color: '#eab308', fontSize: '10px', fontWeight: 900, padding: '2px 6px', borderRadius: '4px', textTransform: 'uppercase' }}>Línea Urquiza</span>
              <span style={{ fontSize: '11px', fontWeight: 800, color: '#1e293b' }}>🕒 {horaActualStr}</span>
            </div>
            <h1 style={{ fontSize: '20px', fontWeight: 900, margin: '4px 0 0 0', textTransform: 'uppercase' }}>Próximos Trenes</h1>
            <p style={{ fontSize: '10px', fontWeight: 700, margin: 0, opacity: 0.85 }}>Metrovías · Vigencia 2026</p>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
            <span style={{
              backgroundColor: alertaRetraso ? '#dc2626' : '#065f46',
              color: '#fff',
              padding: '6px 12px',
              borderRadius: '10px',
              fontSize: '11px',
              fontWeight: 900,
              textTransform: 'uppercase',
              whiteSpace: 'nowrap'
            }}>
              {alertaRetraso ? `Retrasado (+${estadoWeb.minutosRetraso}m)` : 'En Horario'}
            </span>
            {installPrompt && (
              <button
                type="button"
                onClick={instalarPWA}
                style={{
                  backgroundColor: '#0f172a',
                  color: '#eab308',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '3px 8px',
                  fontSize: '10px',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                📲 Instalar App
              </button>
            )}
          </div>
        </div>

        <div style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>

          {/* Banner Offline / Caché */}
          {(isOffline || usandoCacheOffline) && (
            <div style={{
              backgroundColor: 'rgba(234, 179, 8, 0.15)',
              border: '1px solid #eab308',
              color: '#fde047',
              padding: '8px 12px',
              borderRadius: '10px',
              fontSize: '11px',
              fontWeight: 700,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px'
            }}>
              <span>📡 Sin conexión · Mostrando últimos horarios guardados</span>
              {ultimaActualizacion && (
                <span style={{ fontSize: '10px', opacity: 0.85 }}>
                  ({formatearHoraCorta(ultimaActualizacion)})
                </span>
              )}
            </div>
          )}

          {/* Reporte Oficial */}
          <div style={{
            backgroundColor: alertaRetraso ? 'rgba(220, 38, 38, 0.15)' : '#090d16',
            border: alertaRetraso ? '1px solid #dc2626' : '1px solid #334155',
            padding: '12px 14px',
            borderRadius: '10px',
            fontSize: '12px',
            color: alertaRetraso ? '#fca5a5' : '#fbbf24',
            fontWeight: 600,
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '10px', fontWeight: 900, textTransform: 'uppercase', color: '#94a3b8' }}>
                Reporte Oficial de Estado:
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {estadoWeb.minutosRetraso > 0 && (
                  <span style={{ fontSize: '10px', fontWeight: 900, backgroundColor: '#dc2626', color: '#fff', padding: '1px 6px', borderRadius: '4px' }}>
                    +{estadoWeb.minutosRetraso} min auto
                  </span>
                )}
                {ultimaActualizacion && (
                  <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 700 }}>
                    {formatearHoraCorta(ultimaActualizacion)} hs
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void cargarEstadoServicio(true)}
                  disabled={actualizandoEstado}
                  title="Actualizar estado del servicio"
                  style={{
                    backgroundColor: '#1e293b',
                    color: '#eab308',
                    border: '1px solid #475569',
                    borderRadius: '6px',
                    padding: '2px 7px',
                    fontSize: '10px',
                    fontWeight: 800,
                    cursor: actualizandoEstado ? 'wait' : 'pointer',
                    opacity: actualizandoEstado ? 0.6 : 1
                  }}
                >
                  {actualizandoEstado ? '↻ ...' : '↻ Actualizar'}
                </button>
              </div>
            </div>
            <span style={{ color: '#fff', fontWeight: 700, fontSize: '13px' }}>
              {alertaRetraso ? '⚠️ ' : '✅ '} {estadoWeb.mensaje}
            </span>
          </div>

          {/* Selectores de Estación + Favoritos */}
          <div style={{ backgroundColor: '#090d16', border: '1px solid #334155', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label style={{ fontSize: '11px', fontWeight: 800, color: '#eab308', textTransform: 'uppercase' }}>📍 Subo en estación (Origen)</label>
              <select
                value={origenId}
                onChange={e => setOrigenId(Number(e.target.value))}
                style={{ width: '100%', marginTop: '6px', backgroundColor: '#1e293b', border: '2px solid #475569', borderRadius: '8px', padding: '10px', color: '#fff', fontSize: '13px', fontWeight: 700, outline: 'none' }}
              >
                {estaciones.map(est => (<option key={est.id} value={est.id}>{est.nombre}</option>))}
              </select>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', margin: '-4px 0', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={invertirRecorrido}
                style={{ backgroundColor: '#eab308', color: '#0f172a', border: '2px solid #0f172a', borderRadius: '20px', padding: '6px 14px', fontSize: '11px', fontWeight: 900, cursor: 'pointer', textTransform: 'uppercase' }}
              >
                ⇅ Invertir
              </button>
              <button
                type="button"
                onClick={toggleFavorito}
                disabled={!estacionOrigen || !estacionDestino || origenId === destinoId}
                style={{
                  backgroundColor: rutaActualEsFavorita ? 'rgba(234, 179, 8, 0.2)' : '#1e293b',
                  color: rutaActualEsFavorita ? '#fde047' : '#cbd5e1',
                  border: rutaActualEsFavorita ? '1px solid #eab308' : '1px solid #475569',
                  borderRadius: '20px',
                  padding: '6px 12px',
                  fontSize: '11px',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                {rutaActualEsFavorita ? '★ Guardada' : '☆ Guardar ruta'}
              </button>
              <button
                type="button"
                onClick={() => void compartirRuta()}
                style={{
                  backgroundColor: '#1e293b',
                  color: copiadoLink ? '#34d399' : '#cbd5e1',
                  border: '1px solid #475569',
                  borderRadius: '20px',
                  padding: '6px 12px',
                  fontSize: '11px',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                {copiadoLink ? '✓ Link copiado' : '🔗 Compartir'}
              </button>
            </div>

            <div>
              <label style={{ fontSize: '11px', fontWeight: 800, color: '#eab308', textTransform: 'uppercase' }}>🏁 Voy hasta (Destino)</label>
              <select
                value={destinoId}
                onChange={e => setDestinoId(Number(e.target.value))}
                style={{ width: '100%', marginTop: '6px', backgroundColor: '#1e293b', border: '2px solid #475569', borderRadius: '8px', padding: '10px', color: '#fff', fontSize: '13px', fontWeight: 700, outline: 'none' }}
              >
                {estaciones.map(est => (<option key={est.id} value={est.id}>{est.nombre}</option>))}
              </select>
            </div>

            {favoritos.length > 0 && (
              <div style={{ borderTop: '1px solid #1e293b', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontSize: '10px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>
                  ⭐ Rutas Frecuentes
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {favoritos.map(fav => {
                    const activa = fav.origenId === origenId && fav.destinoId === destinoId;
                    return (
                      <div
                        key={`${fav.origenId}-${fav.destinoId}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          backgroundColor: activa ? 'rgba(234, 179, 8, 0.2)' : '#1e293b',
                          border: activa ? '1px solid #eab308' : '1px solid #334155',
                          borderRadius: '999px',
                          overflow: 'hidden'
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOrigenId(fav.origenId);
                            setDestinoId(fav.destinoId);
                          }}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: activa ? '#fde047' : '#e2e8f0',
                            fontSize: '11px',
                            fontWeight: 700,
                            padding: '4px 8px 4px 10px',
                            cursor: 'pointer'
                          }}
                        >
                          {fav.nombreOrigen} ➔ {fav.nombreDestino}
                        </button>
                        <button
                          type="button"
                          onClick={() => eliminarFavorito(fav.origenId, fav.destinoId)}
                          title="Quitar de favoritas"
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#94a3b8',
                            fontSize: '11px',
                            fontWeight: 900,
                            padding: '4px 8px 4px 2px',
                            cursor: 'pointer'
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* DIAGRAMA ESTILO SUBTE CON TIEMPO ESTIMADO */}
          {estacionOrigen && estacionDestino && origenId !== destinoId && (() => {
            const offsetOrg = sentidoActual === 'Lemos' ? estacionOrigen.min_desde_lacroze : estacionOrigen.min_desde_lemos;
            const offsetDst = sentidoActual === 'Lemos' ? estacionDestino.min_desde_lacroze : estacionDestino.min_desde_lemos;
            const tiempoTotalViaje = Math.abs(offsetDst - offsetOrg);
            const cantEstaciones = Math.abs(estacionDestino.orden - estacionOrigen.orden);

            return (
              <div style={{ backgroundColor: '#090d16', border: '1px solid #334155', borderRadius: '12px', padding: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <span style={{ fontSize: '10px', fontWeight: 900, color: '#eab308', textTransform: 'uppercase' }}>
                    🗺️ Esquema de Recorrido
                  </span>
                  <span style={{ fontSize: '11px', fontWeight: 900, backgroundColor: 'rgba(234, 179, 8, 0.15)', color: '#eab308', padding: '2px 8px', borderRadius: '6px', border: '1px solid rgba(234, 179, 8, 0.3)' }}>
                    ⏱️ ~{tiempoTotalViaje} min de viaje ({cantEstaciones} est.)
                  </span>
                </div>

                <div style={{ position: 'relative', margin: '20px 10px 10px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ position: 'absolute', top: '50%', left: '0', right: '0', height: '4px', backgroundColor: '#eab308', transform: 'translateY(-50%)', zIndex: 1 }}></div>

                  <div style={{ zIndex: 2, textAlign: 'center', background: '#090d16', padding: '0 4px' }}>
                    <div style={{ width: '14px', height: '14px', backgroundColor: '#3b82f6', border: '3px solid #fff', borderRadius: '50%', margin: '0 auto 4px auto' }}></div>
                    <span style={{ fontSize: '9px', fontWeight: 800, color: '#60a5fa', display: 'block', maxWidth: '90px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{estacionOrigen.nombre}</span>
                  </div>

                  <div style={{ zIndex: 2, backgroundColor: '#1e293b', border: '1px solid #475569', padding: '2px 8px', borderRadius: '6px', fontSize: '9px', fontWeight: 800, color: '#eab308' }}>
                    {sentidoActual === 'Lemos' ? '➔ Lemos' : '➔ Lacroze'}
                  </div>

                  <div style={{ zIndex: 2, textAlign: 'center', background: '#090d16', padding: '0 4px' }}>
                    <div style={{ width: '14px', height: '14px', backgroundColor: '#ef4444', border: '3px solid #fff', borderRadius: '50%', margin: '0 auto 4px auto' }}></div>
                    <span style={{ fontSize: '9px', fontWeight: 800, color: '#f87171', display: 'block', maxWidth: '90px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{estacionDestino.nombre}</span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Opciones de cronograma y selector de franja horaria */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div style={{ backgroundColor: '#090d16', padding: '10px', borderRadius: '10px', border: '1px solid #334155' }}>
              <label style={{ fontSize: '10px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase' }}>Cronograma</label>
              <select
                value={diaOperacion}
                onChange={e => {
                  setDiaOperacion(e.target.value);
                  cambioManualDiaRef.current = true;
                }}
                style={{ width: '100%', marginTop: '4px', backgroundColor: '#1e293b', color: '#fff', border: '1px solid #475569', borderRadius: '6px', padding: '6px', fontSize: '11px', fontWeight: 700 }}
              >
                <option value="HABILES">Lunes a Viernes</option>
                <option value="SABADOS">Sábados</option>
                <option value="DOMINGOS">Domingos / Feriados</option>
              </select>
            </div>

            <div style={{ backgroundColor: '#090d16', padding: '10px', borderRadius: '10px', border: '1px solid #334155' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ fontSize: '10px', fontWeight: 800, color: '#eab308', textTransform: 'uppercase' }}>Franja Horaria</label>
                {horaFranja !== '' && (
                  <button
                    onClick={() => setHoraFranja('')}
                    style={{ fontSize: '9px', background: 'none', border: 'none', color: '#f87171', cursor: 'pointer', fontWeight: 700 }}
                    title="Volver a hora actual en vivo"
                  >
                    [En vivo]
                  </button>
                )}
              </div>
              <select
                value={horaFranja}
                onChange={e => setHoraFranja(e.target.value)}
                style={{ width: '100%', marginTop: '4px', backgroundColor: '#1e293b', color: '#fbbf24', border: '1px solid #475569', borderRadius: '6px', padding: '6px', fontSize: '11px', fontWeight: 800, outline: 'none' }}
              >
                <option value="">🕒 Hora actual (En vivo)</option>
                {horasDisponibles.map(h => (
                  <option key={h.valor} value={h.valor}>Ver franja {h.etiqueta}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Aviso inteligente de Feriados */}
          {esDiaHabilCalendario && diaOperacion === 'HABILES' && (
            <div style={{
              backgroundColor: '#090d16',
              border: '1px dashed #475569',
              borderRadius: '10px',
              padding: '8px 12px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
              fontSize: '11px',
              color: '#cbd5e1'
            }}>
              <span>🗓️ ¿Hoy es feriado nacional?</span>
              <button
                type="button"
                onClick={() => {
                  setDiaOperacion('DOMINGOS');
                  cambioManualDiaRef.current = true;
                }}
                style={{
                  backgroundColor: 'rgba(234, 179, 8, 0.15)',
                  color: '#eab308',
                  border: '1px solid rgba(234, 179, 8, 0.4)',
                  borderRadius: '6px',
                  padding: '3px 8px',
                  fontSize: '10px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Usar horario Feriados
              </button>
            </div>
          )}

          {esDiaHabilCalendario && diaOperacion === 'DOMINGOS' && (
            <div style={{
              backgroundColor: 'rgba(234, 179, 8, 0.1)',
              border: '1px solid rgba(234, 179, 8, 0.35)',
              borderRadius: '10px',
              padding: '8px 12px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
              fontSize: '11px',
              color: '#fde047'
            }}>
              <span>🗓️ Viendo cronograma de Domingos / Feriados</span>
              <button
                type="button"
                onClick={() => {
                  setDiaOperacion('HABILES');
                  cambioManualDiaRef.current = true;
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  fontSize: '10px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  textDecoration: 'underline'
                }}
              >
                Volver a Hábil
              </button>
            </div>
          )}

          {/* Listado de Trenes de la Franja */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '4px' }}>
            {errorCarga && estaciones.length === 0 ? (
              <div style={{ padding: '16px', textAlign: 'center', fontSize: '12px', color: '#fca5a5', backgroundColor: '#090d16', borderRadius: '10px', border: '1px solid #dc2626', display: 'flex', flexDirection: 'column', gap: '10px', alignItems: 'center' }}>
                <span>No se pudieron cargar las estaciones. Verificá tu conexión.</span>
                <button
                  type="button"
                  onClick={() => {
                    void cargarEstaciones();
                    void cargarEstadoServicio(true);
                  }}
                  style={{ backgroundColor: '#eab308', color: '#0f172a', border: 'none', borderRadius: '8px', padding: '6px 14px', fontSize: '11px', fontWeight: 900, cursor: 'pointer' }}
                >
                  ↻ Reintentar
                </button>
              </div>
            ) : origenId === destinoId && estaciones.length > 0 ? (
              <div style={{ padding: '16px', textAlign: 'center', fontSize: '12px', color: '#fbbf24', backgroundColor: '#090d16', borderRadius: '10px', border: '1px solid #334155' }}>
                Elegí una estación de destino distinta a la de origen.
              </div>
            ) : cargando ? (
              <div style={{ padding: '20px', textAlign: 'center', fontSize: '12px', color: '#eab308', fontWeight: 700 }}>
                Consultando cronograma...
              </div>
            ) : proximosTrenes.length > 0 ? (
              proximosTrenes.map((tren, idx) => (
                <div key={idx} style={{
                  backgroundColor: idx === 0 && horaFranja === '' ? '#0f172a' : '#090d16',
                  border: idx === 0 && horaFranja === '' ? '2px solid #eab308' : '1px solid #334155',
                  borderRadius: '12px',
                  padding: '14px',
                  boxShadow: idx === 0 && horaFranja === '' ? '0 4px 12px rgba(234, 179, 8, 0.15)' : 'none'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <span style={{ fontSize: '11px', fontWeight: 900, color: '#eab308', textTransform: 'uppercase' }}>
                      {horaFranja !== '' ? `🚂 Tren #${idx + 1} de la franja` : (idx === 0 ? '🚂 Próxima Formación' : `Siguiente #${idx + 1}`)}
                    </span>
                    <span style={{
                      fontSize: '10px',
                      fontWeight: 900,
                      padding: '2px 8px',
                      borderRadius: '6px',
                      backgroundColor: tren.retrasado ? '#dc2626' : 'rgba(16, 185, 129, 0.2)',
                      color: tren.retrasado ? '#fff' : '#34d399',
                      border: tren.retrasado ? 'none' : '1px solid rgba(16, 185, 129, 0.4)'
                    }}>
                      {tren.retrasado ? 'Retrasado' : 'A Tiempo'}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <div>
                      {horaFranja === '' && tren.minutosFaltantes === 0 ? (
                        <span style={{ fontSize: '20px', fontWeight: 900, color: '#eab308' }}>EN ANDÉN</span>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px' }}>
                          <span style={{ fontSize: '26px', fontWeight: 900, color: '#fff', lineHeight: 1 }}>{tren.horaPasoOrigen}</span>
                          <span style={{ fontSize: '12px', fontWeight: 800, color: '#eab308' }}>hs</span>
                        </div>
                      )}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '12px', fontWeight: 900, color: '#eab308' }}>
                        {horaFranja === '' ? `Faltan ${tren.minutosFaltantes} min` : `Paso en estación`}
                      </div>
                      <div style={{ fontSize: '11px', color: '#94a3b8' }}>Llega: {tren.horaLlegadaDestino} hs ({tren.tiempoViaje} min viaje)</div>
                    </div>
                  </div>

                  {tren.nota && (
                    <div style={{ marginTop: '8px', fontSize: '11px', fontWeight: 700, color: '#fef08a', backgroundColor: 'rgba(234, 179, 8, 0.2)', padding: '6px 10px', borderRadius: '6px', border: '1px solid rgba(234, 179, 8, 0.4)' }}>
                      ⚠️ {tren.nota}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div style={{ padding: '16px', textAlign: 'center', fontSize: '12px', color: '#94a3b8', backgroundColor: '#090d16', borderRadius: '10px', border: '1px solid #334155' }}>
                No hay servicios programados en esta franja horaria para este sentido.
              </div>
            )}
          </div>
        </div>

        {/* Franja inferior tricolor */}
        <div style={{
          height: '10px',
          background: 'repeating-linear-gradient(45deg, #dc2626, #dc2626 15px, #ffffff 15px, #ffffff 30px)'
        }}></div>

      </div>
    </div>
  );
}
