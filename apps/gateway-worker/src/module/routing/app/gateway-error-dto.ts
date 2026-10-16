export interface GatewayErrorBody {
  error: {
    code: string;
    message: string;
    request_id?: string;
  };
}
