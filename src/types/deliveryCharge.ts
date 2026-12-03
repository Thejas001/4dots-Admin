export interface ProductDeliveryCharge {
  ProductId: number;
  ProductName: string;
  Charge: number;
}

export interface DeliveryChargeConfig {
  DefaultCharge: number;
  ProductCharges: ProductDeliveryCharge[];
}

/** Shape of the API's ServiceResponse<T>. */
export interface ServiceResponse<T> {
  Success: boolean;
  Data?: T;
  Message?: string;
}
