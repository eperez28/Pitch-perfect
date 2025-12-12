export interface LogMessage {
  timestamp: Date;
  sender: 'user' | 'investor' | 'system';
  message: string;
}

export enum ConnectionState {
  DISCONNECTED = 'DISCONNECTED',
  CONNECTING = 'CONNECTING',
  CONNECTED = 'CONNECTED',
  ERROR = 'ERROR',
}
